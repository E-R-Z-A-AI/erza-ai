# Workflows: threat note for project loops (spec 47)

Covers the project nodes, the per-item results, attendance, the loop budget, the one-run rule and the chat start (phase 1); copies, scopes, merging and the run's card (phase 2); and starts by themselves and unattended requests (phase 3).

## What the code can reach

- Card rows through `WorkExchangePort` only: `board.card.create` and `board.card` add `settle` and `comment`, and nothing that starts or completes a card. A card made by a workflow is written as actor `workflow:<workflowId>`.
- File names, sizes, times and hashes of one project through `project.files`; never contents. Kit task rows (ref, state, writes, needs, acceptance) read from the kit files, never written.
- `workflow_card_key` (workflow, project, key): one row per card a workflow made, kept after the card is removed so it is not made again.
- Per-item rows in `run_map_item` (index, label, state, child run, cost, error). No new table for the board.
- No new network, secret or model call. A persona step is the existing session path, with its own manifest and policy.

## Controls

- **Fail closed.** A missing project, a card of another project, a limit or spend that cannot be read: the step does not run and says why. Each new binding refuses on an error and on a timeout.
- **Person only for Done.** No node of this spec reaches In progress or Done; `board.card` offers To do, Blocked and In review, and an epic is never moved to In review. The review and spend limits have no override for a workflow.
- **Capped.** Cards per step `ACC_WORKFLOW_CARDS_PER_STEP`, per run `ACC_WORKFLOW_CARDS_PER_RUN`, files `ACC_WORKFLOW_PROJECT_FILES_MAX`, hash size `ACC_WORKFLOW_PROJECT_FILE_HASH_BYTES`, comments `boardCommentChars`.
- **Paths stay inside the project.** `project.files` refuses `..`, absolute paths, links out of the root, git-ignored and sensitive names. The folder is in the node's manifest `paths`.
- **Attendance is the server's.** `RunService.start` decides it once and stores it; no input, state value or definition field sets it. A child started by `flow.map` or `flow.subworkflow` takes its parent's value; a child an agent starts through a workflow tool is unattended.
- **A persona outside its list is refused.** A `{{` in `personaId`, `asks` or a member's persona is an error at save, and the guard refuses a runtime step whose persona is not in the node's approved list.
- **No writing side by side yet.** A persona that may write, in an item that runs beside others and has no copy of its own, starts no session. The validator says so at save when the map names its workflow as text.
- **The loop budget only gains checks.** One limit for the root run and all runs below it, at most `ACC_WORKFLOW_LOOP_RUN_USD`; a zero or missing setting does not switch it off; unreadable spend refuses the step; with nothing left the remaining items are skipped.
- **One open run.** With `singleRun`, a second start is refused with `run-open`; a schedule records `skipped-busy`.
- **Chat start is local.** It is accepted only from the ERZA page on this computer (`byPersonHere`), only for a workflow linked to that project, and any other sender gets 403.
- **Text is data.** Card and task text reaches a persona only through the fenced hand-off. Approval labels are cut and redacted. The web table shows item labels and errors as text, never as markup.
- **Audit without content.** `run refused: already open`, `cards created by workflow`, `card changed by workflow`, `persona outside manifest refused`, `loop budget reached`, `parallel writing item refused` hold ids, counts and names, never a card title or file content.
- **Phase 2: a copy per writing item.** An item that runs beside others and may write gets an isolated copy on its own branch through Isolation; without one the step refuses (`PARALLEL_WRITE`). The copy is released when its session cannot start.
- **Phase 2: write scope.** `flow.map` `writes` becomes the session's `teamWrites`, so a write outside it still asks; a protected path inside it still asks. A persona whose agent edits without asking ERZA cannot hold a scope, so that step is refused.
- **Phase 2: merging never touches the person's checkout.** `git.integrate` works with git plumbing on the run's branch only, under a per-project lock (`ACC_WORKFLOW_INTEGRATE_LOCK_MS`); it never forces, resets or pushes, and refuses a branch that is not an item copy of this run (`integration refused`). `merge` mode makes publish ask for approval and is audited (`item integrated`, `integration conflict`, `integration undone`).
- **Host checks run the project's own code outside the sandbox, so they are opt-in.** `project.accept` runs the kit's `tasks accept` only when the person turned `hostChecks` on for the project at this computer (confirmed, audited, never remote). It runs in a throwaway detached copy of the run's branch, never the person's checkout, with a minimal environment and a time limit (`ACC_WORKFLOW_HOST_CHECK_TIMEOUT_MS`). It refuses, running nothing, when the branch changed the task's `contract.json` or the kit's scripts and scope settings since it left the current branch, so an agent cannot choose what runs. Output kept on the card is redacted and capped. Audited: `host check run`, `host check refused`.
- **Phase 2: the run's card.** `flow.map` `card` and the card menu's Start with go through the board's own admission (`CardStarts.admit`, no override), and a unique index allows one open run per card. At the run's end the card moves (In review, Blocked, To do) only when the card's last session belongs to the run, so a card the person took over by hand stays where it is. A model's fenced answer is unwrapped by `json.parse` only when the whole text is one fence.
- **Phase 3: starts by itself need the project's opt-in.** `triggers.changes` ("Let workflows start by themselves here") gates every `trigger.file` at save, at publish and at run time (no watcher opens, a pending batch is dropped when it is switched off), and every `board-card-changed` schedule when it is enabled and when it fires (`skipped-off`). It is turned on only from the page on this computer, with a confirm, and audited; `ACC_WORKFLOW_CHANGE_TRIGGERS=0` stops them all.
- **Phase 3: starts by itself.** A board change starts a schedule only when the person made it (`by: person`, created or moved column); the app, ERZA or an agent moving a card starts nothing. A batch file trigger needs `singleRun` at save, and changes seen while, or just before, its own run was going are dropped, so a run never starts itself. A schedule on an event skips a workflow without `singleRun`.
- **Phase 3: unattended requests wait, allow nothing.** `unattendedWait` is off by default and changed only from the page on this computer (`byPersonHere`, a confirm to turn on, audited `unattended wait switched`; listed in `REMOTE_DENIED`). With it on and `ACC_WORKFLOW_UNATTENDED_WAIT` on, the verdict "nobody to ask" for a session of origin `workflow` becomes a pending request; no rule, grant, trusted project or tier policy answers it, the floor and the unattended command allowlist still refuse first, and Telegram's per-kind block is unchanged. The wait is `approvalWaitMinutes` held to `ACC_WORKFLOW_APPROVAL_WAIT_MAX_MS`; when it passes the request is refused, the session stops with "Waited for your answer" and its item ends `blocked`. Time spent waiting is not counted in the session's minutes, and a persona step's time limit is the step limit plus the wait. The Inbox and Telegram cards show that wait as their expiry.

## Web

- The items table and the project's workflow list read only `/api/workflow-runs/:rid/items` and `/api/projects/:id/workflows`; each route has a row in `access.ts` and is scope-checked like the trace.
- **Cancel** posts to the existing cancel route of the item's own run, so it stops that item only.
- **Start with** on a card posts the person's card id to the existing run route; the server checks the card belongs to the project and passes the board's admission.
- The template route `POST /api/workflows/from-loop` makes two ordinary drafts; nothing is published or switched on by it, and publish still asks for approval of the manifest.

## Accepted risk

- A person who starts a loop by hand lets its items ask them in the Inbox; each question carries the item's label. A hand-started loop with many items can ask many questions. The wait is bounded by the approval timeout.
