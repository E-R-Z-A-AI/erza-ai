# Sessions and runtimes

A session is one conversation between a person and an agent runtime, in one folder, driven by the bridge. This page follows a session from start to end: how it is created, how a turn runs, how approvals are decided, and which neighbouring features hook into it. All paths are relative to `server/src/` unless they start with `contracts/`, `mcp-server/` or `docs/`.

ERZA has no agent of its own. Each runtime is an adapter behind one interface; the session manager owns everything that is the same for every runtime. See also [Architecture overview](architecture.md) and, for the user-facing view, [Sessions](../screens/sessions.md).

## Where the code lives

| Concern | Files |
|---|---|
| Lifecycle, turns, approvals, cancel | `features/sessions/manager.ts` |
| HTTP routes and the start helper | `features/sessions/routes.ts` |
| Adapter interface and context | `features/sessions/providers/types.ts` |
| Built-in adapters and the list of them | `features/sessions/providers/index.ts`, `claude.ts`, `codex.ts`, `codex-app-server.ts`, `codex-policy.ts`, `acp.ts`, `stdio-rpc.ts`, `gemini.ts`, `grok.ts`, `agy.ts`, `cli-providers.ts`, `cli-run.ts` |
| Approval decision, tiers, danger, protected paths | `features/sessions/policy.ts`, `risk.ts`, `danger.ts`, `danger-rules.ts`, `protected.ts` |
| Command rules and suggestions | `features/sessions/command-rules.ts`, `command-pattern.ts`, `command-suggest.ts`, `command-rule-routes.ts` |
| Limits and cost accounting | `features/sessions/ceiling.ts`, `running-total.ts` |
| Persistence and handoff | `features/sessions/history.ts`, `handoff.ts` |
| What the project adds to a session | `session-context.ts`, `features/sessions/skills.ts` |
| Shared types | `contracts/api.ts` |

## Session lifecycle

A session record (`SessionRecord` in `contracts/api.ts`) holds the id, project, working folder (`root`), runtime (`provider`), optional `profileId`, `model`, `mode`, `providerSessionId`, the turn counter and an ordered list of events. The manager keeps every record in memory and writes it to the data folder as `sessions/<id>.json` through `SessionHistory`.

### Statuses

`SESSION_STATUSES` in `contracts/api.ts`:

| Status | Meaning |
|---|---|
| `starting` | The first turn has been accepted; the runtime has not produced an event yet. |
| `running` | The runtime is working. Later turns also start as `running`. |
| `awaiting-approval` | At least one request waits for a person. Back to `running` when none is pending. |
| `cancelling` | A cancel was requested; waiting for the runtime to stop. |
| `completed`, `failed` | The turn ended with a successful or unsuccessful result, or with an error. |
| `cancelled` | The turn was cancelled. The status event carries `stop: 'confirmed'` or `'unconfirmed'`. |
| `limited` | Stopped at a ceiling (minutes, steps or spending) set for the run; not a failure. |
| `interrupted` | Set at bridge start for a session that was active when the bridge stopped. |

`ACTIVE_SESSION_STATUSES` is `starting`, `running`, `awaiting-approval` and `cancelling`; `isActiveSession` tests for them. A turn that ended `completed` or `failed` can be continued; so can a cancelled or limited one, as long as the runtime reported a session id.

At bridge start, `SessionManager` loads every stored record. A record that was `cancelling` becomes `cancelled` with an unconfirmed stop; any other active record becomes `interrupted`. A reattach is not attempted. `features/sessions/history.ts` validates each file with zod: an unknown status reads as `interrupted`, events without `kind`, `seq`, `at` and `turn` are dropped, and a stored mode the runtime no longer offers falls back to its default mode.

### Events

Everything a runtime does reaches the session as a `SessionEventBody` (`contracts/api.ts`). The manager stamps `seq`, `at` and `turn`.

| Kind | Content |
|---|---|
| `status` | A status change, with an optional message. |
| `init` | Runtime session id, model, folder, MCP server states. |
| `prompt` | The person's own words for the turn, without the context ERZA put before them. |
| `text` | Visible agent text. |
| `tool` | A tool call or result: name, one-line summary, optional `paths` of files a file tool names. |
| `hook` | A hook response reported by the runtime. |
| `approval` | A request and its state: `pending`, `allowed`, `denied`, `expired`; tier, `decidedBy`, danger reason, rule suggestion. |
| `result` | End of turn: success flag, turns, cost, usage, an optional `limit` and the running total. |
| `error`, `log` | A failure message; a diagnostic line. |

The record keeps at most `ACC_SESSION_EVENT_LIMIT` events; older ones are shifted out and counted in `droppedEvents`. `features/sessions/events.ts` holds `clip` and `summarize`, which bound event text by `ACC_EVENT_OUTPUT_CHARS` and `ACC_EVENT_SUMMARY_CHARS`. `features/sessions/running-total.ts` turns a runtime's running cost and usage totals into the share of one turn.

The history file is written on every status event and at the end of each turn; a failed write is ignored so history never breaks a run.

### Routes

`features/sessions/routes.ts`:

| Route | Purpose |
|---|---|
| `GET /api/sessions` | Summaries, optionally filtered with `?projectId=`. |
| `POST /api/sessions` | Start a session. Body: `projectId`, `prompt`, and optionally `provider` or `profileId`, `model`, `mode`, `skills`, `skillSet`, `stage`, `isolate`, `team`, `confirmDangerous`. |
| `GET /api/sessions/:sid` | The full record and the runtime descriptor. |
| `PATCH /api/sessions/:sid` | Rename. |
| `DELETE /api/sessions/:sid` | Delete a settled session and its history file. Refused while it runs. |
| `POST /api/sessions/:sid/cancel` | Cancel the running turn. |
| `POST /api/sessions/:sid/continue` | Another turn in the same session. |
| `POST /api/sessions/:sid/handoff` | Start a new session on another runtime from this one. |
| `POST /api/sessions/:sid/approvals/:aid` | Answer a pending approval. |
| `GET /api/sessions/:sid/stream` | NDJSON event stream (`?after=<seq>`), with periodic `ping` lines. It uses fetch, not EventSource, so the token travels in a header. |
| `GET/POST/DELETE /api/projects/:id/command-rules` and `POST /api/projects/:id/command-suggestions/declined` | Command rules (`features/sessions/command-rule-routes.ts`). |

`startSession` in the same file is the single way a session is started on request. It resolves the runtime from a provider or profile id, asks the project's `extras` function for the context, MCP servers and skills for that runtime, and calls `SessionManager.create`. If creation throws, the extras' `release` callback undoes what they set up (an isolated copy, for example). Team mode and schedules call it too.

### Creating and continuing

`SessionManager.create` checks, in order: the agent target (`target()`), the prompt (non-empty, at most `ACC_PROMPT_LIMIT_CHARS`), the mode against the descriptor, the dangerous-mode confirmation, and the number of active sessions against `ACC_MAX_RUNNING_SESSIONS` (HTTP 429 when full). It then writes the record, audits `session started`, and starts turn 1.

`continue` refuses when the runtime has no `resume` capability, the session is still active, no `providerSessionId` was ever reported, or the agent profile the session started from was removed or changed runtime. The route additionally refuses when the project or the session's working folder is gone, and resolves MCP servers and skills again for the new turn, keeping the skill ids the session started with. Every continued turn gets the attended ceiling.

## One turn

`runTurn` in `manager.ts` is the same for every runtime.

```
person / schedule / team lead / assistant
        |
        v
startSession (routes.ts)
   extras(project, runtime, choice)      session-context.ts: memory + project context,
        |                                skills, MCP servers; withIsolation, withTeam
        v
SessionManager.create / continue
   validate target, prompt, mode, running-session cap
   record status 'starting'; audit 'session started'
        |
        v
runTurn
   turn++ ; AbortController ; time ceiling timer
   emit status, emit prompt
   await onTurnStarting listeners  ---->  RestorePoints.take (restore point of the folder)
        |
        v
adapter.runTurn(ctx)        ctx = root, prompt, mode, resume id, mcpServers,
        |                         model, launch, skills, ceiling, HARNESS_* env,
        |                         signal, emit, requestApproval
        |
        |-- events ----------> ctx.emit -> record.events -> stream subscribers
        |
        '-- tool needs a decision --> ctx.requestApproval(tool, summary, ...)
                |
                v
           screenRequest (danger, protected paths)  ->  decideRequest
                |                                         |
                | decided in advance                      | null
                v                                         v
           allowed/denied, recorded in         pending approval, status
           the session and the Activity log    'awaiting-approval', timer
                                                          |
                                      person answers / timeout / cancel / provider withdraws
        |
        v
result event -> status completed | failed | limited | cancelled
finally: pending approvals expire, history saved, onTurnSettled listeners
         (memory proposals, conversation search index)
```

Details that are easy to miss:

- Context goes in front of the request. `create` joins the project preamble, the listed-skills block and the prompt into one text, unless the prompt starts with `/`, in which case the prompt is sent unchanged so a slash command still works. The `prompt` event keeps only the person's words.
- `ctx.env` is `harnessIdentityEnv` (`features/sessions/identity.ts`): `HARNESS_AGENT`, `HARNESS_SESSION`, `HARNESS_MODEL`, `HARNESS_PARENT`. Names only; always set, empty when unknown.
- Events arriving after a turn settled are ignored, so a late runtime event never lands on the next turn.
- The verdict: a `result` with `limit` becomes `limited`; a result that succeeded stays `completed` even if a cancel arrived late; no result after an abort is `cancelled`; no result without an abort is `failed` with "The provider ended the turn without a result."
- `describeProviderError` turns a thrown error into a sentence: executable not found, not signed in (with the adapter's `signInHint`), or a generic "stopped with an error".
- `onTurnStarting` and `onTurnSettled` are hooks the composition root (`app.ts`) fills in. A failing starting-listener never blocks the turn and a failing settled-listener never reaches it.

## Runtime adapters

### The interface

`ProviderAdapter` in `features/sessions/providers/types.ts`:

| Member | Purpose |
|---|---|
| `descriptor` | `ProviderDescriptor`: what the runtime is and can do (below). |
| `bundledLabel` | Text shown when no executable is found and the SDK's own binary is used. |
| `signInHint` | Added to a "not signed in" error. |
| `executable()` | Path of the runtime's CLI, or `null`. |
| `runTurn(ctx)` | Runs one turn; reports only through `ctx.emit` and asks only through `ctx.requestApproval`. |
| `nativeSkillName?(skill, root)` | The name the runtime itself knows a skill by, or `null` when it can only be listed in the request. |
| `listModels?()`, `account?()` | Model list and sign-in/usage state, read without running a turn. |
| `profileOnly?` | Not offered as a runtime of its own; started only from an agent profile. |

`ProviderDescriptor` (`contracts/api.ts`) has `id`, `name`, `modes` (each `value`, `label`, `note`, optional `dangerous`), `defaultMode`, `capabilities`, `notes`, an optional `notice` and an optional `study` (`StudySupport`: the `mode` study mode runs in or `null`, `enforced`, and the `limit` ERZA cannot hold back, shown in the UI). `capabilities` has `approvals`, `resume`, `cancel`, `hookEvents` and the optional `mcp`, `skillAllowlist`, `mcpOnlyProject`. The manager reads `approvals` (a request is refused when it is false), `resume` (Continue), `mcp` (whether MCP servers are passed at all), `skillAllowlist` (whether the runtime itself can be limited to the chosen skills) and `mcpOnlyProject` (whether it can be limited to the project's connections).

`TurnContext` carries what one turn needs: `root`, `prompt`, `mode`, `resume` (the runtime's session id from turn 2), `mcpServers`, `model`, `launch` (profile settings), `skills`, `keepRuntimeMcp`, `study`, `env`, `ceiling`, `signal`, `emit` and `requestApproval`.

### Adapters

`createProviders` in `features/sessions/providers/index.ts` is the one place that lists the built-in runtimes.

| Runtime id | Mechanism | Modes | Approvals and notes |
|---|---|---|---|
| `claude` | Claude Agent SDK `query()` in the project folder (`claude.ts`). | `default`, `acceptEdits`, `plan`, `bypassPermissions` (dangerous). | The SDK's `canUseTool` calls `requestApproval`. Before that, in every mode including `bypassPermissions`, a `PreToolUse` hook (`claudeFloorHook`) runs the never-allowed floor (`TurnContext.floor`, `screenRequest` with refuse only) and denies such a call; the refusal is recorded as an approval decided by the floor. A hook that throws would let the call through, so any failure inside the check refuses instead (both measured live on 2026-11-14 with SDK 0.3.322). "Allow for this session" is a narrow SDK permission rule: one exact shell command, or a whole tool; never for `ExitPlanMode` or `Monitor`. Steps and spending ceilings are passed as `maxTurns` and `maxBudgetUsd`. `ACC_CLAUDE_EFFORT`, when set, is passed as `effort` (Claude Code lowers a level the model lacks); a session's own effort (`effort` or `profile` on `POST /api/sessions`, mapped by `models/mapEffort` against the catalog or the runtime's default levels, kept on `SessionRecord.effort`) takes its place and reaches Codex as `modelReasoningEffort` (SDK) or the `turn/start` `effort` field (app-server). A profile's caps go through `withProfileCaps` into the run ceiling and only tighten it. `ACC_CLAUDE_SETTING_SOURCES` limits which Claude Code settings load (user, project, local, or none); unset loads all of them, as in a terminal, so your own hooks and `CLAUDE.md` apply. A run nobody watches (a schedule) uses `ACC_CLAUDE_UNATTENDED_SETTING_SOURCES` instead, `project,local` by default, so your own hooks and `CLAUDE.md` stay out of it. The project and local sources load only while the folder's "what runs here" review is accepted for its current contents (`LaunchReview`, `TurnContext.projectSettings`); otherwise only the user source loads and a log line says why. Skills can be limited natively; MCP is limited to the project's connections unless `keepRuntimeMcp`. Denied MCP tools go to `disallowedTools`. A profile with a base URL sends requests to that endpoint, with only the key variable the profile names. `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_CUSTOM_HEADERS` and the `ANTHROPIC_*_MODEL` variables inherited from the shell are dropped for sessions, model lists and account reads (`claudeSessionEnv`), so a tool that edits the shell profile (Jan's Claude Code integration does) cannot silently send ERZA's sessions elsewhere; `ACC_CLAUDE_INHERIT_ENDPOINT=1` keeps them. |
| `codex` | Codex through its app-server over JSON-RPC on stdio (`codex-app-server.ts`) by default; `ACC_CODEX_TRANSPORT=sdk` selects the Codex SDK (`codex.ts`). | `read-only`, `workspace-write`, `danger-full-access` (dangerous, `projectOptIn`: refused with 409 unless the project has `fullAccess: true`, never unattended). | App-server transport: command, file-change and MCP-tool requests come to `requestApproval`; approval policy is `on-request`, or `never` in full-access mode. SDK transport: approval policy `never`, `approvals` capability false, so a request that would need one is refused. No step or spending limit comes from ERZA; only the time limit applies. Skills are named in the request. |
| `acp` | Any Agent Client Protocol agent started from a command, over JSON-RPC on stdio (`acp.ts`). `profileOnly`. | `default` only. | Each permission request goes to `requestApproval`, is treated as `external` tier, and answers `allow_once` or a reject option, never `allow_always`. The project's MCP servers are passed where the agent supports their transport. A session is reloaded on Continue only if the agent can load sessions. |
| `gemini` | Gemini CLI run headless in the project root, one JSON event per line (`gemini.ts`, `cli-run.ts`). Offered when installed (`ACC_GEMINI`). | `plan`, `auto_edit`. | No approvals: a headless run cannot ask, so ERZA never starts yolo mode and refuses unlisted modes. ERZA's limits go in as an admin settings file that outranks the person's (`gemini-policy.ts`): no shell or web tools, protected paths and ERZA's data folder refused. A shell is allowed only with `ACC_GEMINI_SANDBOX` and a working Docker. Project `.gemini` settings load only when the folder is trusted and, unattended, its what-runs review is accepted. ERZA's MCP connections are not passed on. |
| `grok` | Grok Build `grok -p` with streaming JSON (`grok.ts`, `grok-rules.ts`). Offered when installed (`ACC_GROK`). | `plan`, `acceptEdits`. | No approvals. Grok hooks fail open, so ERZA relies on deny rules on the command line, which beat any allow rule of the person's; never `--yolo` or always-approve. The shell is removed unless `ACC_GROK_SANDBOX` gives a working sandbox. The project's `.grok` settings are not loaded. |
| `agy` | Antigravity CLI headless with a JSON stream (`agy.ts`, `agy-settings.ts`). Offered when installed (`ACC_AGY`). | `plan` (a stored `accept-edits` runs as `plan`). | No approvals, and its stream does not report which rules it applied, so ERZA cannot confirm a deny rule held. Plan mode may still run commands: the picker and the chat header say so, and routing never sends it study or review work. It fails closed: it starts only in plan mode, reads the person's settings first and refuses the run when they approve tools without asking, and stops the run if agy reports such a mode. |

Codex mode checks (`codex-effective-mode.ts`): after `thread/start` and `thread/resume` the app-server's reported approval policy and sandbox are compared with what ERZA asked for. A difference stops the turn with "Codex is running with X, ERZA asked for Y" and an audit row (`mode mismatch`). If the response reports neither field, nothing is claimed: an attended run logs that the mode could not be verified, an unattended run stops (fail closed). Command approval requests run the never-allowed floor (`ctx.floor`) first and are declined without asking the person when it refuses. In full-access mode (`never` policy, no sandbox) Codex sends no requests, so the floor check does not run and only the rule file below stands between a command and the machine.

Codex rules (`codex-policy.ts`): each Codex turn runs from a settings folder with an ERZA-written rule file (`rules/erza.rules`, `ACC_CODEX_POLICY_HOME`) whose `forbidden` rules cover what the floor refuses, spelled the ways a shell accepts them, and the entries of ERZA's data folder, listed again every run (`ACC_CODEX_POLICY_PATH_LIMIT`). The file is written to a temporary name and read back before it counts. Codex full access starts only when the file is in force (`codexFullAccessAllowed`); if it cannot be written, the turn fails with "Full access was not started". Other modes log that Codex runs without the rules. `shell_environment_policy` excludes `ACC_*` from what a command sees, and Codex's own workspace-write sandbox has no network unless `ACC_CODEX_OWN_SANDBOX_NETWORK`; ERZA's sandbox profile (`features/sandbox/policy.ts`) has network unless `ACC_CODEX_WORKSPACE_NETWORK` is off or the project turns it off, and denies other registered projects besides the shared deny list. Rules match command words exactly, so a command spelled in a way the rule file does not list is not stopped.

`stdio-rpc.ts` is the small JSON-RPC-over-stdio client (`RpcProcess`) shared by the Codex app-server and ACP adapters. Its `close` ends the whole process tree, because the runtime starts MCP servers and commands of its own.

Each adapter implements cancel in its own way, behind the same `ctx.signal`: Claude interrupts the SDK query and then stops the commands it started, within a bounded wait; the Codex app-server gets `turn/interrupt` and ACP gets `session/cancel`, and both processes are closed after `ACC_SHUTDOWN_GRACE_MS` if the turn has not ended.

### Adding a runtime

1. Write an adapter file under `features/sessions/providers/` that returns a `ProviderAdapter`, with a `descriptor` whose modes, capabilities and notes describe only what it really does.
2. Add one line to `createProviders` in `features/sessions/providers/index.ts`.
3. If agent profiles may name the runtime, add its id to `AGENT_RUNTIMES` in `contracts/api.ts` and an entry to `RUNTIME_ENDPOINT` in `features/agents/store.ts` (a `Record` over `AgentRuntime`, so the type checker asks for it).
4. Map the runtime's output to `SessionEventBody` and send every approval-worthy request through `ctx.requestApproval`, so tiers, danger rules and the audit log apply without changes.

The manager, routes, audit and web app read capabilities from the descriptor, so no other file names a runtime by id.

## Approvals and policy

When an adapter calls `ctx.requestApproval`, the manager works through a fixed order.

1. Refuse at once if the turn is over or aborted, or the runtime has no `approvals` capability.
2. `screenRequest` (`protected.ts`) reads the request for danger: a command from a command tool (`COMMAND_TOOLS` in `danger.ts`: `Bash`, `PowerShell`, `command`, `Monitor`), or any command an adapter reports, goes through `commandDanger`; paths a file tool reports are checked against the protected places.
3. `decideRequest` (`policy.ts`) returns a verdict or `null`, in this order:
   - a per-tool MCP rule of the project that says `deny`;
   - a danger found with `refuse`: never allowed, no approval offered (`decidedBy: 'floor'`), even for an MCP tool the project allows;
   - a per-tool MCP rule that says `allow`, unless the request carries a danger (a flagged MCP call goes on to the person);
   - an unattended run: denied, because nobody is there to ask (`decidedBy: 'unattended'`);
   - a project command rule that matches (`decidedBy: 'rule'`), unless the command is dangerous or opaque;
   - the project's approval policy for the tool's tier, when it is `allow-logged` (not for `ExitPlanMode`, dangerous or opaque requests);
   - a grant the person gave earlier in the session ("allow for this session").
4. With no verdict the request becomes a pending approval: an `approval` event with state `pending`, and status `awaiting-approval`.

Every verdict that ERZA settles itself is recorded in the session and in the Activity log (area `approvals`); none is silent.

A pending approval ends in one of these ways:

| End | Result |
|---|---|
| `POST /api/sessions/:sid/approvals/:aid` with `allow`, `allow-session`, `allow-always` or `deny` | Allowed once, for the session, as a new command rule, or denied. `allow-session` and `allow-always` need what the request offered: a session grant, or a suggested rule. |
| No answer within `ACC_APPROVAL_TIMEOUT_MS` | Denied, state `expired`, reason "No decision within the approval time limit." |
| A question (AskUserQuestion) unanswered within `ACC_QUESTION_TIMEOUT_MS` | Denied, state `expired`; the agent is told not to guess and to list the questions as open decisions. |
| Cancel | Denied ("Session cancelled."). |
| The runtime withdraws the request | Denied, recorded with actor `agent`. |
| The turn ends | Expired, "The turn ended." |

`GET /api/health` reports `approvalTimeoutMs` and `maxRunningSessions` as `limits`.

### Risk tiers

`RISK_TIERS` in `contracts/api.ts`: `read`, `write`, `shell`, `network`, `external`, ascending. `riskTier` in `risk.ts` assigns the tier from the tool name alone, never from its input:

| Tier | Tools |
|---|---|
| `read` | `Read`, `Grep`, `Glob`, `LS`, `TodoWrite`, `Skill` |
| `write` | `Write`, `Edit`, `MultiEdit`, `NotebookEdit`, `apply_patch`, `file change` |
| `shell` | `Bash`, `PowerShell`, `command`, `KillShell`, `Monitor`, `Task`, `Agent`, `ExitPlanMode` |
| `network` | `WebFetch`, `WebSearch` |
| `external` | Any MCP tool (`mcp__server__tool` for Claude, `server/tool` for Codex), and any tool not in the table |

A project's `approvalPolicy` (`ProjectRecord` in `contracts/api.ts`) maps a tier to `ask` or `allow-logged`; a tier left out is `ask`. `ALWAYS_ASK` (`ExitPlanMode`) is never answered by a policy or a session grant.

### Loop check

`loop-guard.ts` watches each turn's tool calls (name and summary) within the last `ACC_LOOP_WINDOW` calls. When the same call, or two calls taking turns, repeats `ACC_LOOP_REPEAT_LIMIT` times, the session shows a status message once ("it may be stuck"). At twice the limit the turn is stopped as `limited`, through the same path as the time limit, when `ACC_LOOP_ACTION` is `stop`, and always for an unattended run; `warn` (the default) only warns in a watched session, and `off` turns the check off.

### Danger rules and the never-allowed floor

`danger-rules.ts` holds a list of rules over parsed command segments (`command-lexer.ts`, `command-segments.ts`). A rule with `refuse: true` is on the floor: the request is denied outright with "ERZA never runs this". These are: deleting the whole disk, a drive root or the home folder (`rm -rf /.`, `//`, `/./`, `C:/.`, `$HOME/.*` and `Remove-Item C:\*.*` read as the same places), a fork bomb, formatting or overwriting a system disk, piping a download straight into a shell, and anything that reaches ERZA itself: its bridge address (`127.0.0.1`, `localhost`, `[::1]` and `ACC_HOST` with `ACC_PORT`), an `x-acc-token` header, `api-provider-keys.json`, the data folder (`ACC_DATA_DIR`, also spelled from `~`, `$env:LOCALAPPDATA` or `$env:APPDATA`), `ACC_SESSION_TOKEN`, any `ACC_*` variable read from the environment and a dump of the whole environment. More of ERZA's surface is added to `SURFACE_PATTERNS` in `erza-surface.ts` (one function from the places to a pattern); `screenRequest` builds them from the configuration. Commands a shell starts are read as commands too: `wsl`, `bash -c`, `cmd /c`, `Start-Process -ArgumentList` and the decoded text of `-EncodedCommand`. The other rules mark the command dangerous, so it always goes to the person and no policy, rule or session grant can answer it. Their reasons include recursive deletes, discarding uncommitted git work, forcing shared history, destroying database data, privilege escalation, publishing a package, stopping or updating ERZA itself, infrastructure changes, writing to a protected place, and carrying a credential inline. A command longer than `ACC_DANGER_CHECK_MAX_CHARS`, or one that takes more than `ACC_DANGER_CHECK_PARSE_CHARS` to read, is "too long to check completely" and goes to the person when attended. When nobody can answer (an unattended run, the executor, a bypassed permission mode) it is refused (`screenRequest` with `strict`). Persistence is dangerous (so an unattended run denies it): writing `$PROFILE`, `.bashrc`/`.zshrc`, the Startup folder, `schtasks /create`, `Register-ScheduledTask`, and `reg add`/`New-ItemProperty` on a Run key; `mshta`, `rundll32`, `regsvr32`, `bitsadmin` and similar start code. Git state a worktree shares with the real repository is dangerous too: `git remote add|set-url`, `remote.*.url` and `url.*.insteadOf` settings, `git push` to anything but `origin` or to `main` by refspec, `git update-ref`, `git reflog expire`, `gc --prune`, `worktree remove --force`, and `core.hooksPath`. In a linked worktree the protected `.git/hooks` and `.git/config` also cover the shared repository's (found through the `.git` file and `commondir`) and the worktree's `config.worktree`. Three more rules mark a command dangerous: sending a protected file off the machine (`scp`, `rsync`, `curl` and similar with a protected path, `@file` included), a command whose name is built when it runs (`$(echo rm) -rf ~`), and running a script written in the same command. `tests/fixtures/floor-corpus.ts` holds commands by class (destructive, secrets, egress, privileged, history, publish, safe) with the verdict expected; a case marked `gap` is one the check is known to miss (reading a key is not checked, only writing one).

`protected.ts` decides whether a path is protected, resolving links, short names and Windows stream names first. The list is `protectedPaths` in `shared/config.ts`: credential folders under the home directory, `.env` files (not the `.example`, `.sample` and `.template` ones), ERZA's own data folder, and entries from `ACC_PROTECTED_PATHS`.

### Command rules

`CommandRules` stores per-project rules in `command-rules.json`. A rule is an exact command or a fixed start followed by anything. `match` never applies a rule to a dangerous command, a command touching a protected path, or one writing its output to a file. Suggestions and session grants are keyed by the command's kind (`commandKind`: program and subcommand, then anything); `kindOf` offers it for the session only when the exact command and the kind both pass `offerable` and `patternProblem`, and `matchAny` answers later commands with the same exclusions as a rule. The manager offers a rule suggestion on an approval card once per session, when the person has allowed the same kind in enough sessions (`ACC_APPROVAL_SUGGEST_DAYS`, `ACC_APPROVAL_SUGGEST_MIN` and `ACC_APPROVAL_SUGGEST_SESSIONS`); suggestions come from the Activity log's approval rows.

### Bypass modes

A mode with `dangerous: true` needs `confirmDangerous` on start or continue (HTTP 409 otherwise) and is refused for unattended runs. The record gets `dangerous: true`, and the manager writes an Activity row for each flagged command it sees run without asking.

### Ceilings

`RunCeiling` has `minutes`, `turns` and `budgetUsd`, each possibly null. A manager-started session uses `ACC_ATTENDED_MAX_*` (none by default) and a scheduled run or team child uses `ACC_UNATTENDED_MAX_*`; a schedule may lower the values with its own `ceiling`. ERZA enforces the minutes itself, for every runtime, by cancelling the turn with status `limited`. Steps and spending are passed to the runtime only where it can limit them (Claude).

Task spend: `task-spend.ts` walks `handoffFrom`/`handoffTo` and sums each result's `costUsd` (already a turn's own share); no reported cost stays `null`. `SessionManager.watchTask` runs on `init` and `result` events: it stores `observedModel` next to `requestedModel` (the `model` field keeps its old fill-from-init behaviour), emits a status warning and an audit row when `model-check.ts` finds the reported model differs, and when the catalog prices it higher it re-checks the budget at once and cancels the turn as limited. After a result it compares the chain total with the profile's `budgetUsd` (`effort.caps`); at or over, the turn settles as `limited` with ERZA's message and `continue`/handoff creation are refused with 409. The SDK `maxBudgetUsd` is unchanged and stays the second fence. `GET /api/sessions/:id` returns `taskSpend`; a `result` event may carry `models` (keys of the SDK's `modelUsage`).
## Interruption, cancel and continue

`cancel` settles every pending approval as denied first, emits `cancelling`, then aborts the turn's signal. If the runtime has not ended the turn within `ACC_CANCEL_GRACE_MS`, the manager closes the turn itself and records `stop: 'unconfirmed'`. A time limit uses the same path but ends as `limited`. `shutdown` cancels every active turn and waits at most `ACC_SHUTDOWN_GRACE_MS`; a turn still cancelling at exit is stored as cancelled without a confirmed stop at the next start.

A bridge restart cannot reattach to a running turn, so it shows `interrupted`. Continue still works if the runtime saved a session id: the next turn passes it as `resume`.

## Handoff

`POST /api/sessions/:sid/handoff` starts a new session, on any runtime or profile, from a settled one. `handoffPreamble` (`features/sessions/handoff.ts`) builds the opening text: the person's request and the agent's last text of each turn, oldest first, kept to `ACC_HANDOFF_CONTEXT_CHARS` with the newest turns preferred, and up to `ACC_HANDOFF_FILE_LIMIT` files the earlier session changed. The agent's text is fenced as untrusted. The new prompt defaults to "Continue from where the previous session stopped." and cannot start with `/`. If the earlier session ran in a separate copy that still exists, the new one starts in the same copy. The two records point at each other through `handoffFrom` and `handoffTo`.

## Worktree per session

`features/isolation` runs a session in its own git worktree. It is not a session mode: `withIsolation` (`features/isolation/session.ts`) wraps the `extras` function, and when the choice has `isolate`, calls `Isolation.prepare`, which returns a new session id and a working folder. The session's `root` is that folder, so the runtime, restore points and evidence all see the copy.

- `prepare` requires a git repository with at least one commit, and refuses when the copy folder would sit inside the project or the number of active copies reaches `ACC_ISOLATION_WORKTREE_LIMIT`. The folder is under `ACC_ISOLATION_DIR`; the branch is `erza/<first 8 characters of the id>-<slug of the first prompt line>`.
- Uncommitted changes in the main checkout are not copied; the audit row says how many there were.
- When the session finishes, the person decides in the web app: `GET /api/isolation/sessions/:sid` returns the review; `POST .../merge`, `.../keep` and `.../discard` act on it.
  - `merge` needs the main checkout on a branch with no uncommitted tracked changes. It commits pending work in the copy, fast-forwards when possible, otherwise checks for conflicts with `git merge-tree` before making a merge commit, then removes the copy and branch.
  - `keep` commits pending work, removes the copy and keeps the branch.
  - `discard` removes the copy and force-deletes the branch.
- `GET /api/isolation/orphans` and `POST /api/isolation/orphans/remove` list and remove copies that nothing cleans up (session or project gone, folder missing, or unknown to the records).
- Nothing in this feature pushes or resets the main checkout.

Team children can run in their own copies the same way (`isolateChildren`).

## What a session is given

`sessionExtras` in `session-context.ts` is called for every start and continue. It returns a `SessionExtras`: a `preamble`, the `capabilities` shown to the person, `mcp` servers, `skills`, and optional `skillSet` and `keepRuntimeMcp`.

### MCP servers

- Only if the runtime's descriptor has `capabilities.mcp`. The offered ids are the project's `enabledMcp`, or the subset the person chose for this session.
- `McpConnections.specs` (`features/mcp/connections.ts`) returns launch details, leaving out untrusted repository servers, servers whose tool list changed since the person approved it, and pinned servers whose tools cannot be checked now. The project's per-tool `allow` and `deny` rules travel as `toolRules`. `uniqueServerNames` suffixes connections whose sanitised names would clash.
- The adapter hands them to the runtime: Claude as `mcpServers` with `strictMcpConfig` (unless `keepRuntimeMcp`); the Codex app-server as thread configuration with `disabled_tools`; the Codex SDK as `-c` overrides with values passed through the environment; ACP in `session/new`. `capabilities.runtimeMcp` records whether the runtime also loads servers of its own; unattended runs never keep them.
- ERZA's own tools reach sessions this way. See [Agent tools and the user-level harness](agent-tools.md).

### Skills

- The enabled skills of the project (`projectSkills`), or the ids the person picked. With none picked, and `ACC_SKILL_NARROW=auto` plus the `intent` router strategy, `SkillIntent.narrow` (`features/skills/intent/service.ts`) may pick a subset from the prompt and stage; the repository's own skills are never dropped by narrowing.
- A saved skill set arrives as ordered steps (`planSet`, `features/skills/sets/plan.ts`) and is named in the request as numbered steps, using the text of `ACC_SKILL_SET_PROMPT`. `stage` is one of `explore`, `plan`, `build`, `review`, `write`.
- `planSkills` (`features/sessions/skills.ts`) decides how each skill reaches the runtime: `native` when the adapter's `nativeSkillName` returns a name (Claude, for skills in its own folders, the project's `.claude/skills` and installed plugins), otherwise `listed`, meaning the request names the skill and its file. `skillsRestricted` is true only when the runtime itself is limited to the chosen skills.
- `skillsOpened` and `skillOpenedAt` find, from the tool events, which chosen skills the agent actually opened.

### Context

The preamble carries the person's memory (unless memory is paused or the project excluded), the project's description, goals and open items, and, for the personal space, an overview of all projects. When the session has the `erza-tools` connection it also carries the tool hint (`features/agent-tools/hint.ts`): one sentence per tool the project has not denied, from `ACC_CONTEXT_TOOL_HINT` or `ACC_CONTEXT_TOOL_HINT_GENERAL`. Hidden characters are stripped from everything put there.

Everything ERZA adds at the start of a session is measured in characters by `tests/integration/session-weight.test.ts` against the limits in `tests/budgets/session-weight.json`: the context of a general project and of a software project with the kit and ERZA's tools, and the names, descriptions and input schemas of the tools a client receives. The test fails when a number passes its limit.

## Study mode and the launch gate

`SessionManager.create` asks a launch gate (`setLaunchGate`, wired in `createServices` to `LaunchReview.gate` of the `what-runs` feature) before anything else starts; `continue` asks it again for a session not in study mode. The gate throws a 409 naming the unreviewed entries, or says the session runs in study mode (asked for with `study: true` in the request, or the project's `study` flag). In study mode the manager records `study: true` on the session, uses the descriptor's `study.mode` as the mode, and gives the turn no MCP servers, no skills and no `keepRuntimeMcp`.

The adapters apply the rest from `ctx.study`. Claude passes `settingSources: ['user']` (project and local settings, and with them project hooks, skills and `CLAUDE.md`, are not loaded), `tools` set to `ACC_CLAUDE_STUDY_TOOLS` (an allowlist, so a tool added later stays out) and `strictMcpConfig`, in the SDK's `plan` permission mode. Codex runs in its `read-only` sandbox; the Codex app-server decides about project hooks itself, so its descriptor declares that as a limit. The ACP adapter refuses every permission request and also declares the limit. See [What runs here](../screens/overview.md#what-runs-here).

## Restore points

`RestorePoints.take` (`features/restore/restore-points.ts`) is registered with `onTurnStarting` in `app.ts`. It runs before each turn reaches the runtime and copies the project folder into a git object store under `ACC_RESTORE_DIR`, one ref per point. A turn whose folder is unchanged since the last point is added to that point's turn list; a capture that cannot be made is recorded as skipped with a reason. Sessions whose `root` is outside the project folder (separate copies) are left out, because Review changes already undoes those.

Routes (`features/restore/routes.ts`): `GET /api/projects/:id/restore-points`, `GET .../restore-points/:point` for the changed files, and `POST .../restore-points/:point/restore`. Going back needs `confirm`, the file `count` and the `shown` hash of the list the person saw, is refused while any session runs in the project, and first saves an undo point of the present state. `include: 'agent'` puts back only files attributed to a session; `'all'` includes the person's own changes.

## Agent choice and profiles

- A session starts from a provider id or an agent profile id. `AgentProfiles.resolve` (`features/agents/profiles.ts`) returns the runtime, model and `launch` settings synchronously: built-in profiles are `<runtime>` and `<runtime>:<model>` for each model the runtime lists; custom profiles come from `agent-profiles.json` (`features/agents/store.ts`); `local:` profiles are models discovered on a local server and run through Codex. A profile can carry a base URL and key variable name (Claude, Codex) or a command and arguments (ACP). A cloud provider is refused until the person has agreed to it on the Models screen.
- `features/routing` implements Auto. `GET /api/agents/choices` lists each profile with its group and state (ready, limited, signed-out, untested and so on). `POST /api/agents/auto` classifies the prompt with word lists, or from the chosen stage, and `resolveAgent` takes the first agent in `ACC_AUTO_ORDER` that can take the request now. Local models are used only when `ACC_AUTO_LOCAL` allows them, for the kinds in `ACC_AUTO_LOCAL_KINDS`, and only after a passed tool test. No model is called; the reason is written in words. The last decision is remembered per project and stamped on the next session started there as `auto`, with whether the person overrode it. See `docs/agent-routing.md`.
- `features/runtimes` is the toolchain probe. `GET /api/health` returns the versions of PowerShell and Git, each adapter's descriptor with its executable and version, the `limits`, the new-chat defaults and whether the trial is on. Version probes start processes, so `cachedToolchain` reuses a result for `ACC_TOOLCHAIN_CACHE_MS`.

## Reuse by team mode and schedules

Both start ordinary sessions through `startSession`; neither has its own runtime code.

- Team mode (`features/team`). `withTeam` wraps `extras` for a start with a `team` choice. It refuses unattended runs and runtimes without the `mcp` capability, clamps the settings to `ACC_TEAM_MAX_PARALLEL` and `ACC_TEAM_MAX_TASKS`, adds a team preamble, and tells the built-in tools server the lead's id through `ERZA_TEAM_LEAD`, which makes the delegation tools appear for that session only. A child is a normal session with `parentId` and `teamTaskId`, started with actor `agent`, in its own worktree when `isolateChildren` is set, and held to the unattended ceiling. It may use a mode that bypasses approvals only when the lead does and the person allowed it for the team. The tools call `/api/projects/:id/tools/team/*` (`features/team/routes.ts`); `GET /api/sessions/:sid/team` is the view for the person.
- Plan mode (`features/plans`, behind `ACC_PLAN_MODE`). `POST /api/projects/:id/plans` starts a planner session (profile `ACC_PLAN_PLANNER_PROFILE`, mode `ACC_PLAN_PLANNER_MODE`, refused when the runtime lacks that mode) and keeps a `PlanRun` under the planner's session id, saved as `plans/<id>.json` in the data folder (atomic writes through `Store`) on every change. When the planner settles, `spec.ts` parses the last fenced json block of its answer strictly and `planProblem` checks step count, paths inside the project root and the sessions feature's `isProtected`; a failure sets the state `refused` with the reason. `POST /api/plans/:id/approve` runs the steps one after another as ordinary sessions; a failed step is retried up to `ACC_PLAN_STEP_RETRIES` times only when the try passed `didWork` false (the schedules retry rule) and ended `failed`, otherwise the run stops with the evidence. Each finished plan appends one `kind: 'plan'` row (outcome, steps, tries, summed cost, session ids) to the task log beside the per-turn rows, which `TaskLog.read` skips. `AutoDecision.plan` is the router's suggestion (kind plan or change, plus a risk flag or `ACC_PLAN_SUGGEST_FILES` pointed files); it never starts anything. Plans reload at start; one that was `planning` or `running` becomes `interrupted` (audited, never resumed). `POST /api/plans/:id/cancel` marks a planning or running plan `cancelled` first, then cancels the live session (the planner, or the running step's latest try) through the sessions manager, and the executor loop stops without starting another step.
- Schedules (`features/schedules`). `Scheduler.launch` in `runner.ts` calls the same `extras` with `unattended: true` and the schedule's own connections, then `SessionManager.create` with `unattended`, a `scheduleId` and a ceiling. The mode must be one of the descriptor's read-only modes (`plan` or `read-only`, see `modes.ts`). Because the run is unattended, `decideRequest` denies every approval that no MCP rule or never-allowed floor settled. A later tick reads the session's final state and records the outcome. See [Schedules](../screens/schedules.md).
