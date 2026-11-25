# Server features

The bridge server in `server/src` is split into one folder per business capability under `server/src/features/`, plus a small `server/src/shared/` and a few composition files at the top level.

## How a feature is shaped

A feature folder owns its rules, its stored data and its routes. Its `routes.ts` exports a function that returns a Hono app, and its `index.ts` barrel is the public surface: other features import from `../other/index.ts`, never from a file inside it. Larger features have sub-folders with their own `routes.ts` (for example `server/src/features/knowledge/search/routes.ts`) that the barrel re-exports.

Features do not wire each other. `server/src/app.ts` builds every service in `createServices` and mounts every routes function in `createApp`; where one feature needs another's data it receives a function from there (see `server/src/assistant-context.ts`, `server/src/session-context.ts`).

## Feature table

The Uses column is computed from the imports in each feature (type-only imports included) and lists other features reached through their `index.ts`. Every feature also uses `server/src/shared/` and the shared types in `contracts/api.ts`; those are not listed. Stores are names under the data folder (`ACC_DATA_DIR`) unless a setting is named.

| Feature | Responsibility | Main routes | Stores | Uses |
|---|---|---|---|---|
| `agent-tools` | The HTTP side of ERZA's built-in tools that agents call (knowledge search, related files, impact, transcribe, OCR, memory recall); also the spec that launches the tools MCP server. See [Agent tools and the user-level harness](agent-tools.md). | `/api/projects/:id/tools/...` | nothing of its own | artifacts, knowledge, mcp, memory, models, projects |
| `agents` | Agent profiles (a runtime plus model and settings) and probes of what each can do. | `/api/agents/profiles`, `/api/agents/probe` | `agent-profiles.json`, `agent-probes.json` | api-providers, sessions |
| `api-providers` | Registry of model API providers, their keys, consent, connection tests, local model detection and pulls. See [Models and local services](models-services.md). | `/api/providers` | `api-providers.json`, `api-provider-keys.json` | nothing |
| `artifacts` | Lists the files agents produce in a project, previews them, reveals them, and holds review comments on them. | `/api/projects/:id/artifacts`, `/api/projects/:id/artifact/...`, `/api/projects/:id/comments`, `/preview/:ticket` | `reviews/<hex of project id>.json` | projects |
| `assistant` | The quick assistant: routes a typed request to an answer or to a proposed action, held until the person confirms or rejects it. | `/api/assistant/route`, `/api/assistant/proposals/:id/...` | nothing of its own (proposals are held in memory) | knowledge, models |
| `audit` | The tamper-evident audit log and its read route. | `/api/audit` | `audit.ndjson` (setting `ACC_AUDIT_FILE`), with `.1` and `.head` beside it | nothing |
| `dashboard` | Read-only roll-ups over sessions, evidence, skills, harness, models and schedules. | `/api/dashboard` | nothing of its own | evidence, harness, sessions, skills |
| `documents` | Search and questions over a project's own documents (PDF, Office, HTML, Markdown, scans): Docling reads them, bge-m3 vectors and an n-gram word index in LanceDB find them. See [Knowledge and search](knowledge-search.md). | `/api/projects/:id/documents`, `/api/projects/:id/documents/reindex`, `/api/documents/search`, `/api/documents/ask` | `documents/<project id>/` (setting `ACC_DOCUMENTS_DIR`), the cross-encoder's files under `ACC_DOCUMENTS_MODELS_DIR` | artifacts, models, projects |
| `evidence` | Judges what a session changed and ran: changed files, command checks and a verdict, and whether a check ran after the last change to code (`after-change.ts`, which also reads the checks the kit recorded in `.agents/metrics/events.jsonl`). | `/api/sessions/:sid/evidence` | nothing of its own | harness, projects, sessions |
| `executor` | Runs the commands and file writes of unattended Claude sessions itself, behind `ACC_EXECUTOR_UNATTENDED` (off): policy, then the session's worktree, then a receipt. See [The executor](executor.md). | `/api/executor/:sid/run`, `/write`, `/edit` (only when on) | `executor/<session>.jsonl` receipts, Activity log rows | artifacts, data-guard, routing, sessions |
| `guide` | Serves the Guide pages and their images from the docs folder. | `/api/guide`, `/api/guide/:slug`, `/guide-assets/:name` | nothing of its own (reads `ACC_DOCS_DIR`) | nothing |
| `harness` | Detects and drives the Agent Harness Kit in a project: kit state, update plans, and long-running operations. See [The Harness Kit integration](harness-kit.md). | `/api/projects/:id/operations`, `/api/projects/:id/kit...`, `/api/kit...`, `/api/operations/:opId` | nothing of its own (operations are kept in memory; the kit installer writes into the project) | projects |
| `home` | The Home screen summary across projects. | `/api/home` | nothing of its own | artifacts, harness, mcp, overview, projects, skills, workspace |
| `inbox` | Collects what needs attention (approvals, ended sessions, drafts, proposals including the kit's and drafted doc changes, schedules, copies, kit updates) and remembers dismissals. | `/api/inbox` | `inbox-dismissed.json` | harness, mcp, overview |
| `isolation` | Git worktrees for sessions that run in isolation: review, merge, keep, discard, and orphan cleanup. | `/api/isolation/sessions/:sid`, `/api/isolation/orphans` | `isolation.json`, worktrees under `ACC_ISOLATION_DIR` | projects, sessions |
| `kit-numbers` | What the kit recorded per project (metrics report), what ccusage says the sessions there cost, doc changes drafted from drift findings, weekly reports, and the jobs a schedule runs in place of a session. See [The Harness Kit integration](harness-kit.md). | `/api/kit-numbers`, `/api/kit-proposals`, `/api/projects/:id/kit-proposals/accept`, `/api/projects/:id/kit-proposals/reject`, `/api/kit-drafts`, `/api/kit-drafts/:id/apply`, `/api/kit-drafts/:id/reject`, `/api/weekly-reports`, `/api/projects/:id/weekly-report` | `kit-drafts.json`, `weekly-reports.json` | harness, models, projects |
| `knowledge` | Per-project index, search, map, cards and retrieval, plus the cross-project search. See [Knowledge and search](knowledge-search.md). | `/api/projects/:id/knowledge/...`, `/api/projects/:id/card`, `/api/knowledge/queue`, `/api/knowledge/everything` | `knowledge/<project id>.sqlite` | artifacts, harness, models, projects, skills, tasks |
| `ladder` | Escalation ladder for model jobs (doc drafts first): rungs per kind from config, escalation on guard refusals, a once-per-kind approval and daily cap for the paid rung, engine-error classification, per-rung report. See [The Harness Kit integration](harness-kit.md). | `/api/ladder`, `/api/ladder/approvals/:kind` | `ladder.json` | models (types only) |
| `lifecycle` | Start-up and upkeep of the bridge: prerequisite checks, data folder format, backup and restore of the data folder, retention, update and restart, service supervisor, autostart. | `/api/lifecycle/...` | `data-version.json`; backups in `ACC_BACKUP_DIR` | nothing |
| `mcp` | Catalog and connections of MCP servers, secrets, trust, per-project enabling and tool policy. | `/api/mcp/catalog`, `/api/mcp/connections`, `/api/projects/:id/mcp/...` | `mcp-catalog.json`, `mcp-connections.json`, `mcp-secrets.json`, `mcp-prints.json`, `mcp-policy.json` | projects |
| `memory` | The person's identity and saved memories, proposed memories awaiting review, import from ChatGPT or Claude exports, and the project's kit decisions. | `/api/memory/...` | under `ACC_MEMORY_DIR`: `identity.md`, `settings.json`, `entries/<id>.md`, `proposed.json`, `rejected.json` | knowledge, models, projects |
| `models` | Model categories, their saved settings, consent, usage meter and adapters. See [Models and local services](models-services.md). | `/api/models/:category/...` | `models.json`, `models.before-providers.json`, `models-usage.json` | api-providers |
| `overview` | The per-project overview and the project report. | `/api/projects/:id/overview`, `/api/projects/:id/report` | nothing of its own | harness, projects, sessions |
| `packs` | Installable skill packs from git, the person's own packs, and the plugin catalog and overlaps. | `/api/packs`, `/api/packs/yours`, `/api/catalog/...` | `packs.json`, `user-packs.json`, folders under `ACC_PACKS_DIR` and `ACC_PACK_STAGING_DIR` | skills |
| `personal` | The personal space: creating it, its tools for reading across projects, and handoffs of work into a project. | `/api/personal`, `/api/personal/handoffs`, `/api/projects/:id/tools/personal/...` | `personal-handoffs.json` | projects |
| `projects` | The registry of projects, their items, folder browsing and discovery. | `/api/projects`, `/api/folders` | `projects.json`; creates folders under `ACC_PROJECTS_HOME` | workspace |
| `restore` | Restore points: snapshots taken before a turn starts, listed, compared and restored. | `/api/projects/:id/restore-points...` | folder `ACC_RESTORE_DIR`: `objects.git`, `index`, `exclude`, `tmp`, `points.json` | artifacts, evidence, projects |
| `routing` | Chooses an agent for "Auto": the choices, account limits and per-request decisions. | `/api/agents/choices`, `/api/agents/auto` | nothing of its own (account state and decisions are cached in memory) | sessions |
| `runtimes` | Reports the machine's tools and the available runtimes. | `/api/health` | nothing of its own | sessions |
| `schedules` | Scheduled runs of ordinary sessions, or of one of ERZA's own jobs (`kit-drift`, `weekly-report`, run in the background with no session): cadence, retry, ceilings and trust. A run under way is kept on disk (`active`, with `sessionId: null` for a job) so one cut off by a stop is logged at the next tick. | `/api/schedules` | `schedules.json` | projects, sessions |
| `session-search` | Search over past conversations, with a re-index route and an agent tool. | `/api/session-search`, `/api/projects/:id/tools/session-search` | `session-search.sqlite` (setting `ACC_SESSION_SEARCH_INDEX`) | knowledge, projects |
| `sessions` | Runs agent sessions through runtime providers, with approvals, command rules, danger rules, handoff and history. See [Sessions and runtimes](sessions-runtimes.md). | `/api/sessions...`, `/api/projects/:id/command-rules` | `sessions/<id>.json`, `command-rules.json` | projects |
| `settings` | The Settings screen: reads and saves the values of the keys declared in `server/src/shared/config-keys.json`. | `/api/settings` | `settings.json` | nothing |
| `skills` | The skill library and its sources, pins, sets, recommendation, merge drafts, and skills grown from sessions. See [Models and local services](models-services.md) for the models they call. | `/api/skills...`, `/api/projects/:id/skills...`, `/api/projects/:id/skill-sets`, `/api/sessions/:id/skill-grow` | `skill-sources.json`, `skill-pins.json`, `skill-sets.json`, `skill-grow-dismissed.json`, `skill-grow-rejected.json`, `skill-merge-drafts/<id>.json`, `skill-merge-outputs.json`, `skill-vectors.json` (setting `ACC_SKILL_VECTORS_FILE`), merged skills under `ACC_MERGED_SKILLS_DIR` | models, projects |
| `tasks` | Shows the task contracts in a project's `.agents/tasks` folder; display only. | `/api/projects/:id/tasks` | nothing of its own | harness, projects |
| `team` | Team mode: the delegation tools a lead session calls, and the team view of a session. | `/api/projects/:id/tools/team/...`, `/api/sessions/:sid/team` | nothing of its own | evidence, projects, sessions |
| `trial` | The trial report: figures over a period, an export, and the person's marks on sessions. Mounted only when `config.trialEnabled` is true (setting `ACC_TRIAL`, anything but `0`). | `/api/trial`, `/api/trial/marks/:sessionId` | `trial-marks.json` | evidence, sessions |
| `usage-counter` | Counts screens opened and ERZA tool calls per day, and lists what had no use in a number of days. Counts only, nothing of what was asked. | `/api/usage/view`, `/api/usage/unused` | `usage-counter.json` | nothing |
| `user-harness` | Turns ERZA's tools on at the user level, per project, or off: registers the MCP server through the Claude CLI and edits the user's `CLAUDE.md`. | `/api/user-harness`, `/api/user-harness/enable`, `/api/user-harness/per-project`, `/api/user-harness/disable`, `/api/user-tools/:tool` | nothing of its own (edits the file named by `config.userClaudeMd`; the Claude CLI writes its user config and, per project, the local config of the project folder) | nothing |
| `voice` | Speech-to-text for the chat box: receives audio and passes it to the transcriber model. | `/api/voice/transcribe` | temporary audio files in `ACC_VOICE_TEMP_DIR`, which retention clears | models |
| `what-runs` | Reads a project folder as data for what a runtime would start by itself (hooks, `.mcp.json` servers, skill scripts, instruction files), fingerprints it, records what the person accepted in the project registry, and gates session starts; also the study-mode flag. | `/api/projects/:id/runs`, `/api/projects/:id/runs/accept`, `/api/projects/:id/runs/study` | `runsAccepted` and `study` on each record in `projects.json` | mcp, projects, skills |
| `workspace` | The current workspace and the projects home. | `/api/workspace` | `workspaces.json` | nothing |

Removing a project also drops its document index, its doc drafts and its weekly reports (`onRemoved` in `server/src/app.ts`).

## Server shared code

`server/src/shared/` holds only cross-cutting code that belongs to no feature.

| File | What it is |
|---|---|
| `audit.ts` | The `Audit` function type that features receive, so none depends on the audit feature. |
| `config.ts` | The `Config` interface and `loadConfig`, which reads every `ACC_*` setting from the environment. |
| `config-keys.json` | The declared settings with their help text, and which ones the Settings screen may change. |
| `env-file.ts` | Loads the `.env` file at the repository root into the environment. |
| `executables.ts` | Finds an executable on `PATH` or from a configured path. |
| `http.ts` | `HttpError` with a status, and `readBody` for JSON request bodies. |
| `markdown.ts` | Splits front matter, reads list fields and cuts a body into sections. |
| `paths.ts` | Path safety: `isWithin`, `resolveInside`, `PathError`, and `readText` with a size limit. |
| `place.ts` | `hostOf` and `isLocal`: whether a URL points at this machine. |
| `process.ts` | `runProcess` with timeout and output limits, and helpers to list and kill process trees. |
| `redact.ts` | `redactSecrets`: removes secret-looking text from output. |
| `rejections.ts` | `Rejections`: a bounded, time-limited memory of what the person rejected, so it is not offered again at once. |
| `remote.ts` | The remote-access gate: which requests are refused when they arrive through Tailscale. |
| `saved-settings.ts` | Reads the saved `settings.json` and applies it over the environment, with per-key rules. |
| `scan.ts` | Strips hidden text and scans text for steering phrases. |
| `security.ts` | The request guard: host allow-list, origin check and the `x-acc-token` header. |
| `store.ts` | `Store`: JSON files in the data folder, written through a temp file and rename, with quarantine for unreadable files and the per-start token. |
| `text.ts` | Text folding for search, slash-command detection, the model id pattern and plural helpers. |
| `untrusted.ts` | Fences untrusted text and adds the notice that it is not an instruction. |

## Top-level files in server/src

| File | Role |
|---|---|
| `main.ts` | The entry point. Checks the data folder and port, starts the version watch, builds services over a `Store`, starts the service supervisor and the scheduler, serves `createApp` with `@hono/node-server`, and handles shutdown signals. With `--check` it only runs `checkStart`. |
| `boot.ts` | Imported first by `main.ts`: loads `.env` and calls `loadConfig`, so a bad setting stops the start with one line. |
| `load-env.ts` | Loads `.env`, keeps the unmodified environment as `ENVIRONMENT` (what Reset on Settings returns to), then applies the saved settings. |
| `app.ts` | The composition root. `createServices` builds every stateful service once; `createApp` installs the guard and the error handler, mounts every feature's routes, answers unknown `/api/*` paths with 404, and serves the web app for every other path. |
| `start-check.ts` | `checkStart`: builds the services and the app over an empty scratch folder to prove the modules load, without listening or writing to the real data folder. |
| `web-shell.ts` | Serves the built web app from `config.webDist` to a paired browser; the page holds no credential. |
| `assistant-context.ts` | `assistantDeps`: gives the assistant feature what it may know and do, drawn from other features. |
| `session-context.ts` | `sessionExtras`: what a session is told before its request (identity and memory, project description and items, enabled skills, enabled MCP connections). |
