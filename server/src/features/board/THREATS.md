# Board: threat note

Phases 1 and 2 (data model, migration, routes, tracker screens). Layers B and C are not built; their reach (spend, session control, model calls) is not covered here.

## What the code can reach

- Card rows in the structured database (`board_*` tables): titles, descriptions, comments, criteria, links to project paths. Read and written only through the routes below.
- `projects.json`: read once by the importer, copied once to `projects.json.pre-board`, then rewritten without the items.
- No session start, no file writes, no network, no model call, no secret. `links.files` holds text paths only and is never opened.

## Controls

- **Person only.** Every route is declared in `access.ts`; the owner authoriser lets a session call nothing but its own tools and executor, so an agent gets 403 and the denial is audited (`tests/integration/board-access.test.ts`). An undeclared route is refused by default.
- **Done only by the person.** `markDone` takes `{ kind: 'person' }` and is the only writer of `done`. `PATCH`, `create` and `move` refuse it (400). The table check `status <> 'done' OR done_by = 'person'` refuses any other write, NULL included.
- **The system never marks done.** `settle` moves a card to review, blocked or to do after a session ends, by the rules the saved items always had.
- **Numbers never reused.** `board_counter.last_number` only grows, inside the insert transaction; the import takes `max(itemCounter, numbers)`.
- **Migration cannot lose cards.** One transaction per project, an insert count compared with the file, rollback on mismatch; the project then refuses writes and its file stays untouched. A backup copy is taken once before the first card leaves the file.
- **Optimistic lock.** A stale `version` is 409, never a silent overwrite.
- **Input is data.** Search, filters and every value are bound parameters; `LIKE` wildcards are escaped. Zod schemas are strict (unknown keys refused), with every cap read from `boardConfig`. Link paths must be relative and inside the project (no `..`, no drive, no NUL).
- **Audit without content.** `card done`, `card removed`, `card budget set`, `board imported` record the card number or a count, never a title, comment or note (`tests/integration/board-audit.test.ts`). Activity rows keep text only for comments.
- **Fail closed.** The store is migrated and imported before any call is served; a failed open is retried, not skipped.

## Accepted risk

- The legacy item routes (`/api/projects/:id/items*`) can set done for the person (`PATCH` with `done: true`), because existing screens and tests use them. They are person-only like every route above and audited as `card done`.

## Migration on real data

- **Writes wait for the import.** Every write awaits the start-up import before checking whether the project was refused, so no card can land in a project whose import then fails.
- **Backup is verified.** The copy is written to `projects.json.pre-board.tmp`, flushed, renamed, and compared by hash with the source. An existing `.pre-board` that does not parse is never trusted: nothing is moved and every project with items stays read-only.
- **Counts come from the raw file.** The import compares inserted cards with the item count read before parsing, so items the registry could not parse refuse that project rather than being stripped. A session linked to two items refuses it too, and every run link is counted.
- **A store recovered empty is not a new store.** A project the file marks as already moved (`boardAdopted`) with no `board_import` row is refused and read-only, with a pointer to the quarantined store and `.pre-board`. It is never imported as zero cards, so numbers do not restart.
- **Rollback.** Reverting to an older build after the move shows no items: the file no longer holds them. `.pre-board` holds the items as they were before the move only, not cards made since.
- **Edits are checked in the database.** A card update carries its version in the `WHERE`, so a concurrent write answers 409 on any provider. A system move after a session ends is applied only if the card is still in progress, checked inside the transaction, so a done made meanwhile stands. Linking a session to a card happens in the same transaction as the move.
- **Comments** are capped per card by `ACC_BOARD_COMMENTS_MAX`, audited as `card commented` with the card number and count only, and announced as a card change.

## Kit task link

- **One direction.** A card holds a ref (`S-001/T-001`) in `links.task`; the board only reads the kit's CONTRACT.md and REPORT.md and never writes under the project's `.agents` folder. The kit files stay the source of truth for task state.
- **The ref is never a path.** It must match `S-<digits>/T-<digits>` (bounded, checked before any file is touched, in the create route and in the card schema) and is only compared with the `scope/id` read from each contract; no part of it is joined into a path. The folders come from a walk that skips links, `_TEMPLATE` and, for suggestions, `done/`; every read goes through `readText`, which refuses a file whose real location is outside the project.
- **Capped.** Contracts read per project (`ACC_BOARD_KIT_TASKS_MAX`), file size (`ACC_FILE_LIMIT_CHARS`), acceptance bullets and their length (the card criteria limits), the blocked reason (`ACC_BOARD_KIT_REASON_CHARS`).
- **File text is text.** Titles, owners, reasons and file bodies are shown as plain text; the file preview renders markdown without links or images and redacts credential-like values.
- **Proposals only.** A done, review or blocked task produces a proposal in the card detail and nothing else; no read changes a card. Done still goes through the person-only route and the table check. A missing or moved task reads as missing, never as an error.
- **Migration.** `002-board-kit-task` adds `task: null` to the links of existing cards in one transaction (hash-checked like every migration, store backups unchanged) and changes the column default; a link edit that omits `task` keeps the stored one.

## Smart proposals (layer C)

- **Reach added:** one tool-free model call per Write it up, answer and Break into cards, with the card's title, description and criteria, or the goal text, sent to the agent profile set in `ACC_BOARD_WRITER_PROFILE` or `ACC_BOARD_BREAKDOWN_PROFILE`. Empty refuses the action before any call. Stuck, next card and who fits call no model.
- **Spend and policy:** the call goes through the same workflow policy gate and model binding the estimate uses, so the profile's policy, budgets and egress rules apply. Timeout `ACC_BOARD_SMART_TIMEOUT_MS`.
- **Text is data:** card text, the person's answers and the goal are fenced with `fenceUntrusted` and masked by People before they leave; the answer must parse to a fixed schema or nothing is stored. The kind, card and dedupe key of a proposal come from code, never from the model.
- **Proposals only:** `board/smart/` holds a `ProposalSink`, which can only add a row. Applying is `ProposalDecider`, reached only from the person-only `board.decide` routes; a unit test scans `smart/` for any import that changes a card. A proposal is refused as stale when its card's version moved, an edited payload is checked against the card caps (paths must stay inside the project), and a proposal is applied at most once (state is moved from open in the same statement).
- **Flood control:** one open proposal per key, a dismissed key is never offered again, at most `ACC_BOARD_PROPOSAL_OPEN_MAX` open per project, expiry after `ACC_BOARD_PROPOSAL_TTL_DAYS`. `ACC_BOARD_SMART=0` stops them all.
- **Learning holds counts only:** `board_agent_fit` keeps assignee id, label and three counts; no card text, comment or file name.
- **Audit:** `proposal applied` and `proposal dismissed` with the kind, ids and a count, never payload text.

- **Opening staged kit tasks commits to the project, so it is opt-in.** With `openStaged` on (turned on only at this computer, audited, never remote), a workflow wave renames `CONTRACT.planned.md` to `CONTRACT.md` for a task whose state is ready and whose every `needs` task is done, runs the kit's `tasks check`, and commits on the base branch. It never runs on a dirty tree or a card branch, never edits `contract.json`, `.agents/harness` or decisions, skips a draft task (an owner decision), and on a failed check reverts and leaves one Inbox note. Audited: `staged tasks opened`, `staged tasks not opened`.
