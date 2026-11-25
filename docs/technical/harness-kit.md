# The Harness Kit integration

ERZA bundles the Agent Harness Kit, installs it into projects with the kit's own PowerShell installer, runs a fixed list of the kit's commands, and reads the kit's JSON report to show a project's state; it never reimplements what the kit decides.

The kit is a separate repository of scripts, hooks and templates that give every agent session in a repository the same working rules. ERZA's side is `server/src/features/harness`, plus read-only views in `server/src/features/overview` and `server/src/features/tasks`, and two screens in the web app. For the user's view see [Kit screen](../screens/kit.md) and [Harness screen](../screens/harness.md).

## The bundled kit

`vendor/agent-harness-kit` is the Agent Harness Kit and its only source of truth: edit it here, in this repository. The old separate kit repository is retired and is never read from or copied in.

| Path | Contents |
| --- | --- |
| `install.ps1`, `install.sh`, `installer/` | The installers. ERZA runs only `install.ps1`. `installer/` holds `Replacement.ps1`, `install.bash` and `merge-wiring.pl`. |
| `kit/` | What is copied into a project: `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.agents/`, `.claude/` and `.codex/` (hooks, commands, the `workflow` scripts, the `harness-kit` skill). |
| `README.md` | The kit's own readme. |
| `VERSION` | One line: the kit's release, `vX.Y.Z`. The installers stamp it into a project. |
| `COMMITS` | The kit's change log, newest first, one line per change as short hash, date and subject separated by tabs; each release opens its group with a `vX.Y.Z` row. The rows from before v2.1.0 come from the retired kit repository. |
| `RELEASED_AT` | The ERZA commit the last release was cut at; the next release lists the commits under this folder after it. |

`VERSION` and `COMMITS` exist because an installed project, and the **Kit** screen, need a version and a change list without asking git about this folder. `.gitattributes` marks `vendor/agent-harness-kit/**` as `eol=lf`.

### Changing the kit and releasing it

Change the kit in place, under `vendor/agent-harness-kit`, and commit it like any other change. Nothing is copied in. To try a change against a project without committing, point `ACC_KIT_DIR` (and `ACC_TEST_KIT` for the tests) at a copy.

`npm run kit-release -- <major|minor|patch|x.y.z> [--dry-run]` (`scripts/kit-release.ts`) cuts a release. It refuses uncommitted changes under the kit folder, lists the commits under `vendor/agent-harness-kit` since the commit in `RELEASED_AT` (`git log`, without `VERSION`, `COMMITS` and `RELEASED_AT` themselves), refuses when there are none, bumps `VERSION` (a bump is read from the leading `x.y.z` of the current version, so `v2.0.1-10-ga81047b` plus `minor` is `v2.1.0`), prepends a `vX.Y.Z` row and those commits to `COMMITS`, and writes the current `HEAD` to `RELEASED_AT`. Then commit those three files. `--dry-run` prints what it would do and writes nothing.

A project is compared with the kit by its stamp (`.claude/harness-kit.version`: `<version> <date> profile=<p>`). A stamp `vX.Y.Z` is placed at that release's row in `COMMITS`; an older stamp (`8589a12`, `v2.0.1-10-ga81047b`) is placed at its commit. A project's `behind` is the number of changes listed above that row, so every earlier stamp is behind the current release and a project installed from the current release is not.

## Where the kit is read from

`ACC_KIT_DIR` (`kitDir` in `server/src/shared/config.ts`) overrides the kit folder; unset, it is `BUNDLED_KIT_DIR`, the `vendor/agent-harness-kit` folder. The related settings are `ACC_KIT_LOG_COMMITS` (commits listed), `ACC_KIT_FILE_LIMIT` (kit files listed per project) and `ACC_PWSH` (the PowerShell executable; see `server/src/shared/config.ts` for how its default is chosen).

`kitSource` in `server/src/features/harness/kit.ts` returns a `KitSource`: the directory, whether it is the bundled one, whether it is available, its version, and an error text. A folder counts as a kit only if it has both `install.ps1` and `kit/`. The version is the first line of `VERSION` when that file exists (a bundled copy); otherwise it is `git describe --always --dirty` run in the folder. This is the same string the installer stamps into a project, so the two compare directly. `GET /api/kit` returns it.

`erza doctor` and setup also check the kit folder (the `kit` check in `server/src/features/lifecycle/checks.ts` passes when the folder exists and warns otherwise); that is ERZA's own health check, separate from the kit's `doctor` below.

## Server modules

| File | Role |
| --- | --- |
| `kit.ts` | `kitSource`; `runInstaller` (starts `install.ps1`); `replacePlan` (runs `-Replace -Plan` and validates its JSON with a zod schema); `archivedTo`; `scriptPolicyEnv`. |
| `workflow.ts` | `OPERATIONS` (the fixed command table), `detectHarness`, how `workflow.ps1` is invoked, `reportSchema` and `parseReport`. |
| `operations.ts` | `OperationRunner`: runs operations, keeps history and the last report per project. |
| `status.ts` | Turns a report or a process result into the shared status words and operation verdicts. |
| `kit-project.ts` | `kitState`: what the kit looks like inside one project; `readKitFile`. |
| `kit-changes.ts` | `kitChanges`, `kitUpdates`, `updatePlan`: how far each project is behind the kit. |
| `context-files.ts` | `contextFileChecks`: scans agent context files for hidden or steering text. |
| `routes.ts` | The HTTP routes. |
| `index.ts` | The feature's public surface. |

`detectHarness` decides the layout of a folder: `none` when `.claude/scripts/workflow/workflow.ps1` is missing, `current` when `.agents/harness/scopes.json` also exists, otherwise `earlier`. It also reads the first line of `.claude/harness-kit.version` (the installer's stamp, `<git describe> <date>`) and notes whether `.claude/settings.json` and `.codex/hooks.json` exist.

## Operations

`OPERATIONS` in `workflow.ts` is the only list of things a request can ask the bridge to run for the kit. (The kit numbers, drift check and proposals below run three more kit commands with their own arguments.) The comment on it states the rule: arguments are constants, and nothing from a request reaches an argument list. A request carries only an operation name, checked with `isOperationName`.

| Operation | Runs | Writes or runs project code |
| --- | --- | --- |
| `report` | `workflow.ps1 report -Json` | no |
| `doctor` | `workflow.ps1 doctor -Json` | no |
| `tasks-check` | `workflow.ps1 tasks check` | no |
| `handoff-validate` | `workflow.ps1 handoff validate` | no |
| `check-index` | `workflow.ps1 check-index` | no |
| `impact` | `workflow.ps1 impact -Json` | no |
| `build-index` | `workflow.ps1 build-index` | writes `.agents/index.generated.json` |
| `verify-execute` | `workflow.ps1 verify -Execute` | runs the project's own build and test commands; slow |
| `verify-full` | `workflow.ps1 verify -Execute -Full` | also runs the commands scopes.json marks `"full": true` (the whole-project build and tests); slowest |
| `install-kit` | `install.ps1` (no extra args) | writes the kit files; existing files are kept |
| `update-kit` | `install.ps1 -Update` | replaces the kit engine; `AGENTS.md` and `.agents/` are kept; in a shared-skills project (`.agents/skills/` exists) the `harness-kit` skill is also refreshed there and in each `skills.mirrors` folder, no other skill |
| `replace-kit` | `install.ps1 -Replace` | moves the old agent setup to `.harness-archive/<time>/` with an `ARCHIVE.md`, then installs; nothing is deleted |

After a successful `install-kit` or `replace-kit`, ERZA adds one command rule to that project only (`GATE_COMMAND_RULES` in `workflow.ts`, through the sessions feature's `CommandRules`): `sh .claude/scripts/workflow/workflow verify -Execute`, the command the kit's completion gate names when no task is open. `tasks accept <S-xxx/T-xxx>` changes with every task, and the pattern check refuses a rule that wide for `sh` (it would also cover `... accept -c rm -rf /`), so each task's accept command is approved on its own card or by a rule naming that task. A rule the danger checks refuse is skipped; the install stands.

The kit's commit hook install (run by the installer) also writes a `pre-commit` hook that runs `workflow refresh-index`: a stale `.agents/index.generated.json` is rebuilt and staged so the commit carries it. The `commit-msg` check only warns where that hook is missing.

### Confirmation

`requiresConfirmation(op)` is true when the operation writes something or runs project code. For those, `POST /api/projects/:id/operations` answers 428 unless the body has `confirm: true`; the message names what would be written or that project code would run. The web screens send `confirm: true` only after the person presses an explicit confirm button.

The route also rejects these cases:

- An unknown name, or `report`, which is not accepted here (it is started through `POST /api/projects/:id/report` instead).
- The personal space, which is not a project.
- `install-kit` when a kit is already installed (409), and any operation other than `install-kit` and `replace-kit` when none is installed (409).
- A kit operation when the kit folder is not available (409).

### Invoking the scripts

`runWorkflow` picks the command. The three kit operations go to `runInstaller`; all others run the project's `.claude/scripts/workflow/workflow.ps1` through `workflowInvocation`.

On Windows both paths wrap the script in a PowerShell `-Command` whose text is a constant. It switches the console to UTF-8 (so Arabic and other non-Latin output is not turned into `?`), then runs the script with `-File`, so the exit code is exact. The script path, the PowerShell path and, for the installer, the target folder travel in environment variables (`ACC_WORKFLOW_PWSH`, `ACC_WORKFLOW_SCRIPT`, `ACC_KIT_INSTALLER`, `ACC_KIT_TARGET`), not in the command text. For Windows PowerShell 5.1 only, `PSExecutionPolicyPreference=Bypass` is set for that process. On other systems it runs `-File` directly.

`runInstaller` first runs `git init --quiet` when asked to (only `install-kit`) and the folder has no `.git`, so the kit's git-history features work; nothing is committed. The installer is run with the kit folder as its working directory and the project as `-Target`.

Timeouts come from config: `diagnosticTimeoutMs` for most operations and `verifyTimeoutMs` for `verify-execute` (the entries marked `slow`). Output is capped by `outputLimitChars`.

### OperationRunner

`OperationRunner` in `operations.ts` implements `ReportSource`, so other features can read the last report but cannot run anything.

- `start(projectId, root, op)` allows one run per project and operation: a second request joins the run in flight (`joined: true`) instead of starting another.
- Each run is an `Operation` record (status, message, timing, exit code, stdout, stderr, parsed JSON). History is kept per project in memory, capped by `operationHistory`; it is not persisted.
- `classifyOperation` in `status.ts` gives the status: exit 0 is `passed`; exit 1 is `failed` (the check found problems); another code is `error`; plus `not-installed` (PowerShell not found), `timeout`, `cancelled`. A passing `replace-kit` reads the `archive <folder>/` line the installer prints and puts it in the message.
- `cancel(id)` aborts one run; `cancelAll()` aborts all.
- For `report`, the result is validated and cached per project (see below).

After a run, `routes.ts` does follow-up work:

- A finished `doctor`, `verify-execute`, `verify-full` or `build-index` starts a fresh `report` so the screens agree.
- A passing kit operation runs `build-index`, then `report`. If it was `install-kit` or `replace-kit` on a project that is not `software`, the project's kind is changed to `software` and an audit entry is written.
- Runs (except `report`) are written to the audit log as started and finished, with `person` as actor when requested from the web and `app` for follow-up runs.

Other routes: `GET /api/projects/:id/operations` (history, with output cut to `listOutputChars`), `GET /api/operations/:opId` (one record in full), `POST /api/operations/:opId/cancel`.

## The report and its validation

`report -Json` prints the kit's whole view of a project: repository, branch and head, doctor result, tasks with evidence and claims, handoff streams, the last verification, knowledge file counts, and hook wiring.

`parseReport` in `workflow.ts` finds the first `[` or `{` in the output, parses the JSON, and validates it with `reportSchema` (zod). Reasons for the shape of the schema, all in the code:

- PowerShell prints a one-element array as a bare value and an empty one as `null`, so list fields go through a preprocess that always yields arrays.
- Newer fields an older kit does not send (for example a task's `claim`) have `catch` defaults, so an older kit still validates.
- `schemaMatchesContract` is a compile-time check that the validated type equals `HarnessReport` in `contracts/api.ts`.

If the output has no JSON, or the JSON does not fit, `parseReport` throws `HarnessOutputError`. `OperationRunner.storeReport` then keeps the previous report and records the error text. Exit code 1 from `report` still counts as content, because the report prints even when doctor has errors.

`GET /api/projects/:id/overview` returns the cached report with its time and error; `POST /api/projects/:id/report` runs `report` and returns the new overview (409 when no kit is installed).

## Doctor and the brief

The kit's `doctor` is a command of `workflow.ps1` (`.claude/scripts/workflow/doctor/Doctor.ps1`). ERZA runs it in two ways: as the `doctor` operation, and as the `doctor` section inside every `report`. `HarnessReport.doctor` carries `passed`, `errors`, `warnings` and counts checked. ERZA then shows it:

- `doctorStatus` in `status.ts`: no report is `unknown`, failed doctor is `failed`, warnings only is `warning`, otherwise `verified`.
- `attention()` in `server/src/features/overview/overview.ts` adds one pointer line when doctor has errors; the Overview screen lists each error itself.
- The Inbox (`server/src/features/inbox/health.ts`, `kitHealth`) raises an item when a project's doctor has errors, when the last verification failed, or when the Claude Code or Codex hook wiring is off.
- `ProjectSummary.report.doctor` carries the doctor status for the project list and rail.

Do not confuse this with `erza doctor` and the `kit` check in `server/src/features/lifecycle/checks.ts`, which are ERZA's own install health report (`CheckResult` in `contracts/api.ts`).

The brief is the kit's session-brief hook (`.claude/hooks/session-brief.ps1`, `.sh`, and the same under `.codex/hooks/`), which prints context at the start of an agent session. This is separate from `briefOperation` in `routes.ts` (which only shortens an operation's output for listings) and from the web app's project brief.

### Git repositories nested in the root

The handling is in the kit, not in ERZA's TypeScript. `kit/.claude/scripts/workflow/doctor/NestedRepositories.ps1` defines `Get-NestedRepositoryWarning`: it lists direct subfolders (other than `.git`) that have their own `.git`, and returns a warning that their files are invisible to route, verify, commit-check and the Stop check's view of shell edits, advising to install the kit inside each or start the session in the one worked on. `Doctor.ps1` adds that text to its warnings. The session-brief hooks print the same warning at session start (`session-brief.ps1` calls the same function; `session-brief.sh` does the check in shell). In ERZA the doctor warning arrives as one of `report.doctor.warnings` and shows wherever warnings are shown. ERZA itself has no nested-repository code in the harness feature.

## Numbers, drift and doc drafts

`server/src/features/kit-numbers` reads what a kit 2.0 project recorded about itself, sets it beside what its agent sessions cost, and turns the kit's drift findings into doc changes the person approves. It runs the kit's `workflow.ps1` through `runWorkflowArgs` (in `harness/workflow.ts`), which takes arguments the caller has built from constants or validated values; the operation table above is not involved.

| File | Role |
| --- | --- |
| `commands.ts` | The three kit commands, their JSON schemas, `hasKitNumbers`. |
| `numbers.ts` | `KitNumbersService`: per project, the kit's report and the cost of its sessions. |
| `cost.ts` | `CostLedger` (ccusage) and `SessionPlaces` (which project a session ran in). |
| `proposals.ts` | `waitingProposals`: reads the kit's proposals inbox. |
| `drafts.ts` | `DocDrafts`: drafts, their safety checks, apply and reject. |
| `weekly.ts` | `WeeklyReports`: the weekly report of one project. |
| `jobs.ts` | `KitJobs`, which a schedule runs in place of a session, and `approver`. |
| `routes.ts` | The routes below. |

### Kit commands

| Command | Arguments | Used for |
| --- | --- | --- |
| metrics | `metrics report -Since <yyyy-mm-dd> -Json` | Counts of the kit's own events (gate blocks, checks run and passed, task accepts, drift findings, proposals, refused commits), counts from git (commits, with a `Check:` line, saying work was not run, fix-like, docs only), and a baseline of the same git counts from before the kit. |
| drift | `drift -Since <yyyy-mm-dd> -Json` | Docs the scopes name and `AGENTS.md`, checked against the code over the last `ACC_DRIFT_DAYS` days: the docs read, the findings, and the report file the kit wrote. |
| proposals | `proposals accept\|reject <file>` | The kit moves the file out of `.agents/proposals/inbox/` and records the decision. |

- `hasKitNumbers` is true when `.claude/scripts/workflow/metrics/MetricsReport.ps1` exists. A kit older than 2.0 has no metrics, drift or proposals commands; the screen then says so and shows only cost.
- `kitJson` fails with the exit code and the first output when the script does not exit with 0 or prints no JSON. The output is read with `parseJsonOutput` and validated with a zod schema that turns PowerShell's bare one-element arrays and nulls into arrays and zeros. The time limit is `diagnosticTimeoutMs`.
- `decideProposal` passes a file name on only when its name matches `^[\w.-]+\.md$` and a file of that name is in the inbox now.
- `waitingProposals` reads `.agents/proposals/inbox/*.md` directly, without starting PowerShell, so the Inbox can list them on every poll. It takes the title from the first line and `session` and `created` from the front matter; a name starting with `drift-` is a drift report.

### Numbers and cost

`GET /api/kit-numbers` returns one row per project. `KitNumbersService.report` runs the metrics command for the last `ACC_KIT_NUMBERS_DAYS` days and keeps the answer per project for `ACC_KIT_NUMBERS_CACHE_MS`; `?fresh=1` skips both caches. A row appears only for a project with kit events, a costed session, or a problem to show.

`CostLedger` runs ccusage, the version pinned in `package.json`:

```
node <ACC_COST_CLI> session --json --since <yyyymmdd> [--offline]
```

in the home folder, with `ACC_COST_TIMEOUT_MS` and an output limit of `ACC_COST_OUTPUT_CHARS`. It reads the last `ACC_COST_DAYS` days and reuses one reading for `ACC_COST_CACHE_MS`. `ACC_COST_OFFLINE` prices sessions with ccusage's bundled prices. If ccusage is missing, fails, or prints something other than its session JSON, the reading carries a `problem` that the screen shows, with no cost.

`SessionPlaces` decides which registered project each session ran in. Only folder and file names and one line are read; no message, token count or cost comes from these files.

- Claude Code: the session's file is found under `ACC_CLAUDE_PROJECTS_DIR`. Claude Code names the folder after the working directory with every other character turned into `-`, so a session belongs to the project with the longest path whose folder name equals the session's folder or is a prefix of it (a subfolder of the project).
- Codex: the working directory on the first line of the session file under `ACC_CODEX_SESSIONS_DIR`; the project with the longest path that contains it.
- A session that matches no project is counted as unassigned.

### Doc drafts

Each doc is drafted by the escalation ladder (`server/src/features/ladder`, below): the local rung, then, only if you allowed it, a paid one. The checks in the list below apply to every rung. The rest of this section describes the whole-file call; the local rung uses the edit envelope instead unless `ACC_LADDER_ENVELOPE=0`.

The `kit-drift` schedule job runs `driftReport`. If there are findings, `DocDrafts.draft` makes one draft per doc the findings name (a finding opens with the doc in backticks, as `doc` or `doc:line`). The chat model gets `ACC_KIT_DRAFT_PROMPT`, then the file name, its findings, the recent commits (`git log` over the drift window, cut at `ACC_KIT_DRAFT_LOG_CHARS`) and the whole file, with `maxTokens` of `ACC_KIT_DRAFT_MAX_TOKENS` and `whole: true`, so a reply cut off at the limit is an error and not a truncated doc (see [Models and local services](models-services.md)). A doc is not drafted when it does not exist or lies outside the repository, when a draft for it is already waiting, or when it is longer than `ACC_KIT_DRAFT_DOC_CHARS`. Without a chat model no draft is made and the findings stay in the Inbox as the kit wrote them.

#### Escalation ladder

`ACC_LADDER_DOC_DRAFT` lists the rungs in order (default `local,api`):

- `local`: the chat model set under Models. It gets `ACC_LADDER_REFUSALS_BEFORE_UP` attempts (default 2) per doc; a retry is told the reasons the earlier attempt was refused.
- `cli`: an unattended agent session (`ACC_LADDER_CLI_RUNTIME`, default `claude`) started in the runtime's read-only or plan mode, so it cannot write. It gets a minimal prompt (the doc, its findings, the recent commits and the earlier refusal reasons) and must answer only with the same `{edits: [{path, search, replace}]}` envelope as the local rung. ERZA waits up to `ACC_LADDER_CLI_TIMEOUT_MS` (default 300000; past it the session is cancelled and the draft goes up a rung), parses the envelope strictly from the session's final text, applies it itself and runs the same guards. One attempt per doc. Its cost is the one the session result reports, counted in the per-rung report. It is skipped, with a reason, when the project is in study mode, the project is unknown, or the runtime is missing or has no read-only mode.
- `api`: a paid chat model set only through `ACC_LADDER_API_ADAPTER`, `_URL`, `_MODEL` and `_KEY_ENV`, never the everyday chat model. One attempt per doc, with the whole file. It needs all of: those settings, a once-per-kind approval (`POST /api/ladder/approvals/doc-draft`, or the button under a draft; recorded in `ladder.json` with the host and audited, and asked again if the host changes) and room under `ACC_LADDER_API_DAILY_USD`. Every attempt reserves `ACC_LADDER_API_USD_PER_ATTEMPT` against that cap, and every crossing into it is written to Activity.

A rung is left on a guard refusal, not on the model's own confidence. The next rung starts from a fresh checkpoint: the doc, its findings and the refusal reasons, not the failed reply. A model call that fails is sorted by `classifyEngineError`: context overflow and an unreachable engine go up a rung; a rate limit is repeated `ACC_LADDER_ENGINE_RETRIES` times after `ACC_LADDER_RETRY_DELAY_MS`; an authentication failure stops the ladder for that doc, since a person has to fix a key.

`GET /api/ladder` reports per rung: attempts, drafts offered, refusals by guard, engine errors by class, skips by reason, the amount reserved and the cost per accepted draft. Providers do not report cost to ERZA through the chat service, so for `local` and `api` that figure is the reserve per attempt; the `cli` rung adds the cost its session reports (when it reports one). It stays null until a draft is accepted. Not built yet: skipping a rung whose measured pass rate is too low (`ACC_LADDER_MIN_PASS_RATE`); it waits for the bake-off numbers.

#### Edit envelope (local rung)

The local rung sends only the markdown section each finding's line falls in (the whole doc if a finding names no line) and asks for `{"edits": [{path, search, replace}]}` under a JSON schema where the adapter supports it (Ollama `format`, OpenAI-compatible `response_format`). `path` is an enum of the one doc in scope. ERZA parses strictly and applies an edit only when `search` is a verbatim substring that appears exactly once in the doc; invalid JSON, another path, an empty, missing or repeated search are refusals with their own codes (`invalid-envelope`, `path-not-allowed`, `search-empty`, `search-not-found`, `search-not-unique`). The five guards then run on the result as for any rung. The edit prompt is `ACC_KIT_DRAFT_EDIT_PROMPT`.

Bake-off hook: change the chat model under Models, trigger `kit-drift` runs on the logged refusal cases, and read `GET /api/ladder` per model; set `ACC_LADDER_ENVELOPE=0` to compare the envelope with the whole-file call on the same model. The model table itself needs live runs and is not part of this code.

A reply is cleaned and checked before it is offered:

- A fence around the whole file is removed. The doc's own line endings and final newline are restored, so an unchanged line does not show as changed.
- A reply that changes nothing is dropped.
- `inventedPaths`: a backticked path containing `/` on a line the draft adds that does not exist in the repository is the kit's own drift rule applied to the fix; a model asked to repair a wrong path tends to guess another one. URLs and globs are not counted. The draft is dropped.
- `unaskedRemovals`: a removed line more than two lines from every line a finding names (`doc:57`) is a deletion nobody asked for. The draft is dropped. Findings without line numbers skip this check.
- `rewrittenShare`: a draft that removes or rewrites more than `ACC_KIT_DRAFT_MAX_REWRITE_SHARE` (default 0.3) of the doc's non-blank lines is dropped, whatever the findings. A stale-doc finding names no line, and a local model answered one by replacing a runbook with a summary.

Each reason a doc was not drafted is returned and recorded in the run's summary. An offered draft is kept in `kit-drafts.json` with the text before and after, the findings and the report file it came from; waiting and decided drafts are each kept up to `ACC_KIT_DRAFT_LIMIT`. If the drafts do not cover every finding of a report, they are detached from it, so the report stays in the Inbox for the rest.

The doc is written only when the person applies a draft (`POST /api/kit-drafts/:id/apply`):

- It is written only while the doc is still exactly the text the draft was made from; otherwise the draft becomes `stale` and nothing is written.
- The new text goes to a temporary file beside the doc and is renamed over it, so a write that fails leaves the doc as it was (409).
- The decision records who approved: `approver` reads `git config user.name` in the project, else the machine's user name. An Activity row (area `harness`, actor `person`) is written for apply and for reject.
- When every draft of one drift report is decided, the report is closed through the kit: `proposals accept` if any draft was applied, else `reject`. If that fails it stays in the Inbox to be decided by hand.

### Weekly reports

`WeeklyReports.write` collects facts for one project: the metrics report, the git subjects of the last `ACC_WEEKLY_REPORT_DAYS` days, and the count, cost and output tokens of its costed sessions. The chat model writes the report from those facts alone (`ACC_WEEKLY_REPORT_PROMPT`, `ACC_WEEKLY_REPORT_MAX_TOKENS`). Reports are kept in `weekly-reports.json`, `ACC_WEEKLY_REPORT_KEEP` per project, for the person; they are never put into an agent's context. `GET /api/weekly-reports` lists them (optional `projectId`), and `POST /api/projects/:id/weekly-report` writes one now, answering 409 with the reason when it cannot.

### Jobs

A schedule can carry `job: 'kit-drift' | 'weekly-report'` instead of a runtime and prompt (`SCHEDULE_JOBS` in `contracts/api.ts`). `Scheduler` runs the job in the background through `KitJobs.run`, with no session; the result text is the run's summary, and a failure is a failed run like any other. The job is part of the schedule's trust key, so a schedule whose job changes is not trusted until it passes a run by hand. If recording a finished run fails, that is logged, not thrown. See [Server features](server-features.md) for the schedules feature.

### Routes

| Route | Purpose |
| --- | --- |
| `GET /api/kit-numbers` | Per project: events, git counts, baseline, proposals waiting, cost; `costFrom`, `costProblem`, `unassignedSessions`. |
| `GET /api/kit-proposals` | The kit's proposals waiting in every project. |
| `POST /api/projects/:id/kit-proposals/accept`, `.../reject` | Body `{ file }`; runs the kit's `proposals` command, answers 409 if no such proposal waits. Writes an Activity row with the approver. |
| `GET /api/kit-drafts` | Drafts, waiting and decided. |
| `GET /api/ladder`, `POST`/`DELETE /api/ladder/approvals/:kind` | Per-rung report; allow or withdraw the paid rung for a job kind. |
| `POST /api/kit-drafts/:id/apply`, `.../reject` | Decide one draft. |
| `GET /api/weekly-reports`, `POST /api/projects/:id/weekly-report` | List and write weekly reports. |

The Inbox shows waiting drafts as "A change to `<doc>`" items to review and rejects, and the other proposals with Accept and Reject (`kitProposals` in `server/src/features/inbox/sources.ts`); a drift report whose drafts wait is hidden until they are decided.

### Checks the session ran after its last change

`server/src/features/evidence/after-change.ts` answers whether a check ran after a session's last change to code, for the Evidence panel. `kitChecks` reads the lines with `"hook":"check"` from `.agents/metrics/events.jsonl` and `events.1.jsonl` in the project (the kit's own record, with the command and its exit code; command text goes through `redactSecrets`). `afterChange` returns nothing when the session changed no code. Otherwise a kit check at or after the last edit wins (`source: 'kit'`, with the exit code); else the last check the session ran itself (`source: 'session'`); else `unknown` when a check may have run that cannot be read (piped output, or events the record dropped); else `no`. It applies to `software` projects only.

## Detecting kit updates

`server/src/features/harness/kit-changes.ts`:

- `stampCommit(stamp)` extracts the commit hex from an earlier kit's stamp (`<describe> <date>`); a stamp `vX.Y.Z` is looked up as a release row instead.
- `history(config)` gives the kit's commits: for a bundled folder, from `COMMITS` (tab-separated; the `vX.Y.Z` release rows mark where a release stamp sits and are not counted as changes); for a checkout, from `git log` and `git rev-list --count <commit>..HEAD` in `kitDir`. With a bundled copy and a stamp commit not found in `COMMITS`, how far behind is `null` (unknown).
- `kitUpdates(config, projects)` returns, for each registered project whose folder exists and has a kit (`layout` not `none`), a `KitProject`: stamp, install date, `behind` (commits since its commit) and the commits `since`. It returns `[]` when the kit is unavailable.
- `kitChanges` adds the kit's recent commits and, if `kitDir` has `CHANGELOG.md` or `RELEASES.md`, its text (redacted, limited by `fileLimitChars`). It backs `GET /api/kit/changes`.

The Inbox consumes `kitUpdates` (wired in `server/src/app.ts`, cached for `inboxKitCacheMs`): `kitUpdateItems` creates one item when any project is behind, whose id changes when the set or counts change so a dismissal ends with the next change. The kit panel also compares a project's stamp with `KitSource.version` to offer an update.

`updatePlan` (`GET /api/projects/:id/kit-plan`) tells what `update-kit` would do per kit file: `add`, `same`, `replace`, `keep` or `merge`. It reads `$engine` (a regex), `$wiring` (a list), `$fullOnly` (the skeletons only the `full` profile installs, left out of the plan unless the stamp says `profile=full`) and `$retiredHooks` out of the text of `install.ps1`; a wiring file is `merge` only when the merge would change it (`kit-wiring.ts`: every kit hook present as the kit states it, no superseded kit command left, every deny rule present), otherwise `same`; if either is not found in the expected form it returns `known: false` with the reason, rather than guessing.

`replacePlan` (`GET /api/projects/:id/kit/replace-plan`, read-only) runs `install.ps1 -Replace -Plan`, validates the JSON (`found`, `archive`, `dirty`, `refusal`, `mentions`, `mentionsTotal`), and returns 502 if the installer's answer cannot be read.

## Kit state in a project

`kitState` in `kit-project.ts` backs `GET /api/projects/:id/kit`: layout, stamp and install date, the list of kit files (path, size, short SHA-256), whether the list was cut at `kitFileLimit`, the number of scopes in `.agents/harness/scopes.json`, whether the git pre-commit hook mentions `workflow.ps1` (`commitCheck`), and the project's recent commits touching kit paths (`kitLogCommits`).

Which paths count as the kit is fixed by `KIT_FILES` and `KIT_DIRS` in that file. `GET /api/projects/:id/kit/file?path=` reads one such file only (`isKitPath`; links are never followed; secrets are redacted; output is truncated at `fileLimitChars`).

## Overview and tasks

`server/src/features/overview`:

- `buildOverview` (`GET /api/projects/:id/overview`) combines git state, `detectHarness`, the cached report, statuses (`doctor`, `verification`, Claude and Codex hooks), a task summary, attention items, recent operations and the active session count. Attention items come from `attention(report)` (doctor errors, blocked tasks, tasks claiming done without fresh evidence, handoffs waiting or stale, failed or stale verification) plus `contextFileChecks` for hidden or steering text in the configured context files.
- `projectSummary` gives the one-line state shown in the project list and rail; for a `general` project it looks for no git and no kit.
- `wiringStatus` keeps three words apart: wiring present is `configured`, seen firing in a session is `observed`, neither is `verified`.

`server/src/features/tasks` is display-only: `GET /api/projects/:id/tasks` merges the report's tasks with the contract files under `.agents/tasks/*/CONTRACT.md` (and `REPORT.md` beside them). A contract the report does not list yet appears with `unknown` evidence. Validation, state and evidence stay with `workflow.ps1`. Both features take the kit's report through `ReportSource` and run nothing themselves, except that the Overview route `POST /api/projects/:id/report` starts the `report` operation.

`GET /api/projects/:id/harness` (the records under `.agents/`) is served by `server/src/features/knowledge/routes.ts`, not by the harness feature.

## Web screens

| Screen | Folder | Shows |
| --- | --- | --- |
| Kit (`kit`) | `web/src/features/harness` (`KitView`, `KitNow`, `KitFiles`, `KitAdvanced`, `kitSummary.ts`, `kitFiles.ts`) | A project's kit: what it does, who it guards, checks, held tasks, recent activity, file tree and file reader; an Advanced tab with the update plan and the kit's changes. |
| Harness (`harness`) | `web/src/features/harness` (`HarnessView` and its tabs) | The records agents keep under `.agents/`, read-only. Its Tasks tab renders `web/src/features/tasks`. |
| Kit numbers panel | `web/src/features/kit-numbers` (`KitNumbersPanel`, `DocDraftReview`, `lineDiff.ts`) | The Kit tab of the Dashboard: per project the kit's counts, the git counts beside the baseline, sessions and cost, and the weekly report with a button to write one. `DocDraftReview` opens inside an Inbox item: the findings, a line diff of the draft, Apply and Reject. |
| Overview (`overview`) | `web/src/features/overview` (`OverviewView`, `Findings`) | Project state, findings, and buttons for the diagnostic operations, with a confirm step for the two that write or run code. |
| Kit panel | `web/src/features/overview/KitPanel.tsx` | Install, update, repair and replace. Used by Kit, Overview and the project brief. |

Both Kit and Overview read the overview and load the report once on opening if there is none. `KitPanel` reads `/api/kit` and the replace plan, posts to `POST /api/projects/:id/operations` with `confirm: true` after its own confirm notice, and polls `GET /api/operations/:id` every `settings.operationPollMs` until the run ends. It then reloads and offers to start a session with `/harness-init` (it puts that text in the composer draft; nothing starts until the person sends it). Kit and Harness are shown only for `software` projects.

`web/src/features/harness` imports `overview` and `tasks` only through their `index.ts`, as the architecture test requires. `tests/unit/kit-screen.test.ts` covers the Kit screen's pure helpers.
