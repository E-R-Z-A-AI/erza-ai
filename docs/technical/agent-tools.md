# Agent tools and the user-level harness

ERZA gives the agents it runs a small set of tools of its own, as MCP servers that talk back to the bridge. A third server, registered in the user's own Claude Code configuration, lets sessions that ERZA did not start read the same project knowledge. This page covers the three servers, how they reach the bridge, which tools each offers, and how the user-level switch registers one of them. Paths are relative to the repository root.

Sessions that carry these tools are described in [Sessions and runtimes](sessions-runtimes.md); the MCP connection model (trust, pinned tool lists, per-tool rules) is in `server/src/features/mcp/`.

## The three servers

| Server | File | MCP name | Started by | Scope |
|---|---|---|---|---|
| ERZA tools | `mcp-server/erza-tools.ts` | `erza-tools` | The runtime, for each session that has the connection enabled | One project (or the personal space) |
| Personal tools | `mcp-server/personal-tools.ts` | none of its own | Imported by the two servers around it | Registers the cross-project tools on a server it is handed |
| User tools | `mcp-server/user-tools.ts` | `erza-user-tools` | Claude Code, from the user's own configuration | No project; read-only |

All three are stdio MCP servers built with `@modelcontextprotocol/sdk` (`McpServer`, `StdioServerTransport`). `personal-tools.ts` is not a process: it exports `registerPersonalTools(server, bridge, answer, outside)`, which both `erza-tools.ts` and `user-tools.ts` call.

## How they reach the bridge

The servers hold no data. Each tool call becomes an HTTP `POST` to the bridge on the loopback address, carrying the bridge token.

- Address: `http://<host>:<port>`, from `loadConfig()` in `server/src/shared/config.ts` (`ACC_HOST`, `ACC_PORT`). The runtime may start the server with a bare environment, so the launch spec passes `ACC_HOST`, `ACC_PORT` and `ACC_DATA_DIR` explicitly.
- Token: read on every call from the file `token` in the data folder. The bridge writes a fresh token there at each start (`Store.issueToken` in `server/src/shared/store.ts`). It is sent in the `x-acc-token` header (`TOKEN_HEADER` in `server/src/shared/security.ts`). If the file is missing the tool answers that ERZA is not running.
- Guard: the same `guard` middleware as for the web app applies: it checks the Host header, the Origin when present, and the token on every `/api/` route.
- Project: `erza-tools.ts` posts to `/api/projects/<ERZA_PROJECT_ID>/tools/<tool>`. The project id comes from the environment variable `ERZA_PROJECT_ID` (`PROJECT_ID_ENV` in config); without it the tool says the server only works in sessions started from ERZA.
- Answers: every result is wrapped with `withUntrustedNotice`, and text that came from outside (file passages, transcripts, other agents' replies) is passed through `fenceUntrusted` (`server/src/shared/untrusted.ts`). Errors from the bridge come back as an MCP error result with the bridge's message.

### The launch spec

`erzaToolsSpec` in `server/src/features/agent-tools/spec.ts` builds the stdio spec: `config.nodePath` running `config.erzaToolsServer` (`ACC_ERZA_TOOLS_SERVER`; by default `mcp-server/erza-tools.ts`), with environment `ACC_HOST`, `ACC_PORT`, `ACC_DATA_DIR`, and:

| Variable | Set when | Effect in `erza-tools.ts` |
|---|---|---|
| `ERZA_PROJECT_ID` | A project is known | Which project the bridge calls are for. |
| `ERZA_PERSONAL` | The project is the personal space | Registers the cross-project tools and leaves out `related_files`, `impact` and `file_outline`. |
| `ERZA_TEAM_LEAD` | The session was started as a team lead (added by `withTeam`, `server/src/features/team/session.ts`) | Registers the five delegation tools. The value is the lead's session id, sent with each call. |

## Tools of `erza-tools`

Names are the real MCP tool names. The route is relative to `/api/projects/:id/tools/`.

### Always offered

| Tool | Route | What it does |
|---|---|---|
| `knowledge_search` | `knowledge-search` | Searches the project's indexed files and returns the best passages with file and location. |
| `transcribe_file` | `transcribe` | Turns an audio or video file in the project into timestamped text, using the transcription service set up in ERZA. |
| `ocr_file` | `ocr` | Turns a PDF, scan or image in the project into Markdown, using the OCR service set up in ERZA. |
| `recall_memory` | `memory-recall` | Returns the person's profile and the notes saved for this project, the same ones given at session start. |
| `session_search` | `session-search` | Searches past conversations (requests and replies, not tool output), or reads a stretch of one by `sessionId` and `seq`. |

### Offered outside the personal space

| Tool | Route | What it does |
|---|---|---|
| `related_files` | `related-files` | Files linked to one file in the knowledge map: links, imports, closeness in meaning, shared rare names. |
| `file_outline` | `file-outline` | The symbols of one code file with their line numbers, its size and line count, so the agent reads only the lines it needs. |
| `impact` | `impact` | Files that depend on one file, and files it depends on; the kit scopes that own it when the project has a generated kit index. |

### Offered in the personal space only (`ERZA_PERSONAL=1`)

These are registered by `registerPersonalTools` in `mcp-server/personal-tools.ts`.

| Tool | Route (under `tools/personal/`) | What it does |
|---|---|---|
| `list_projects` | `projects` | Every project except those excluded from memory, with a card, goals, open items and when it was last worked on. |
| `recent_conversations` | `conversations` | Recent conversations across projects, newest first, with status and how each ended. |
| `project_knowledge_search` | `knowledge-search` | Searches the files of one named project. |
| `search_everything` | `everything` | One search across the indexed files of all projects. |
| `hand_to_project` | `handoff` | Proposes work as a new conversation in a project. Nothing starts; the person reads it under Personal and starts it or not. |

### Offered to a team lead only (`ERZA_TEAM_LEAD` set)

| Tool | Route (under `tools/team/`) | What it does |
|---|---|---|
| `delegate_task` | `delegate` | Starts a sub-agent on one task with an allowed profile. |
| `task_status` | `status` | Status of one delegated task. |
| `task_result` | `result` | Final text, commands run, changed files and, for an isolated task, the branch and its changes. |
| `list_tasks` | `list` | All tasks of the run and the team's limits. |
| `cancel_task` | `cancel` | Stops a running sub-agent. |

## Which tools are read-only

There are three separate things, and they are easy to mix up.

1. The MCP annotation. In `erza-tools.ts` the constant `readOnly = { readOnlyHint: true, openWorldHint: false }` is set as `annotations` on `knowledge_search`, `related_files`, `impact`, `file_outline`, `transcribe_file`, `ocr_file`, `recall_memory`, `session_search`, `task_status`, `task_result` and `list_tasks`, and on the personal tools `list_projects`, `recent_conversations`, `project_knowledge_search` and `search_everything`. `hand_to_project` carries `readOnlyHint: false, destructiveHint: false`; `cancel_task` carries `readOnlyHint: false, destructiveHint: true`; `delegate_task` sets no annotations. The annotation describes the tool to the runtime; ERZA does not enforce it, except in `user-tools.ts`, where it is the filter (see below).
2. The bridge routes. `server/src/features/agent-tools/routes.ts` states its routes are read-only: nothing there writes to the project or to memory. The personal routes (`server/src/features/personal/tools.ts`) only read, apart from `handoff`, which records a proposal in `personal-handoffs.json`; they refuse any project that is not the personal space with HTTP 403 and write counts, never what was read, to the Activity log (area `personal`). The team routes act on child sessions.
3. The approval allow-list. ERZA's approval policy treats every MCP tool as the `external` tier (`server/src/features/sessions/risk.ts`), so by default a call asks the person. The names in `config.erzaToolsAllowed` (`ACC_ERZA_TOOLS_ALLOWED`) are written once as `allow` tool rules when a project first gets the connection; for the personal space `config.personalToolsAllowed` (`ACC_PERSONAL_TOOLS_ALLOWED`) is added. The defaults in `shared/config.ts` are `knowledge_search`, `related_files`, `impact`, `file_outline`, `recall_memory`, `session_search`, `graph_overview`, `graph_find`, `graph_neighbours`, `graph_path`, and for the personal space also `list_projects`, `recent_conversations`, `project_knowledge_search`, `search_everything` and `hand_to_project`. `transcribe_file`, `ocr_file` and the team tools are not in the defaults, so they ask. After seeding, the rules belong to the person: `PUT /api/projects/:id/mcp/:connection/tools/:tool` sets `ask`, `allow` or `deny`.

An allowed call is still recorded: `decideRequest` returns "Allowed by your MCP tool policy.", written to the session and the Activity log.

## Bridge routes

`agentToolRoutes` (`server/src/features/agent-tools/routes.ts`) serves the file and model-backed tools under `POST /api/projects/:id/tools/`:

| Route | Behaviour |
|---|---|
| `knowledge-search` | `query` required; `limit` is capped at `config.knowledgeSearchLimit`; goes through `KnowledgeRetrieval.ask`. |
| `related-files`, `impact` | `path` required; answered from the knowledge map. |
| `file-outline` | `path` required; answered from the search index (`KnowledgeSearch.outline`): the symbols, `bytes`, and `lines` (null for a file that is not plain text). `found` is false for a file the index does not hold. |
| `transcribe`, `ocr` | Return HTTP 503 when no such service is set up under Models. The file is checked by `modelInput` (`features/agent-tools/files.ts`): inside the project once links are resolved, not a credential file, within `ACC_AGENT_TOOL_FILE_BYTES`, and a type the service accepts. Output is cut at `ACC_AGENT_TOOL_TEXT_CHARS`; the call is bounded by `ACC_AGENT_TOOL_TIMEOUT_MS`. |
| `memory-recall` | Profile and notes for the project, or nothing when memory is paused or the project excluded (`withheld`). |

Other routes under the same prefix live with their features: `session-search` in `server/src/features/session-search/routes.ts` (the personal space always searches all projects; a project session never reaches into the personal space; memory withheld returns nothing), `personal/*` in `server/src/features/personal/tools.ts`, and `team/*` in `server/src/features/team/routes.ts`. All are mounted in `server/src/app.ts`.

Every successful call under `/api/projects/:id/tools/` is counted by tool name for the usage counter (`deps.usage.tool` in `server/src/app.ts`): a count per day in `usage-counter.json`, nothing of what was asked. Only names in `ERZA_TOOL_KEYS` (`server/src/features/usage-counter/counter.ts`) are counted, and `GET /api/usage/unused` lists the ones with no call in `ACC_USAGE_UNUSED_DAYS` days.

## How ERZA's tools are seeded for a project

The `erza-tools` connection is built in: `McpConnections` is constructed in `createServices` (`server/src/app.ts`) with `erzaToolsSpec(config, isPersonal)` as its `builtin`. It appears in the connection list with origin "ERZA tools (built in)". It is trusted because it ships with the app, and its launch spec is made per project at the time a session starts.

In `createApp` (`server/src/app.ts`), `withTools(project)`:

- does nothing when `ACC_ERZA_TOOLS_DEFAULT` is off;
- otherwise calls `connections.seedBuiltin(project.id, allow)`, where `allow` is `config.erzaToolsAllowed`, plus `config.personalToolsAllowed` for the personal space. `McpPolicy.seed` writes the `allow` rules once per project and connection and returns true only the first time;
- on that first time, enables the connection for the project with `registry.setEnabled(project.id, 'enabledMcp', id, true)`.

It runs for every registered project at startup, and again whenever a session is started through the main `extras` function (it is passed to `sessionExtras` as `prepare`). After the first use the person can switch the connection off or change its rules, and it is not forced back on. Which other connections reach a session, and how, is covered in [Sessions and runtimes](sessions-runtimes.md).

## The user-level harness

A session started in a terminal, outside ERZA, has no project id and no ERZA tools. The user-level harness (`server/src/features/user-harness/`) lets the person add a read-only server to their own Claude Code configuration so those sessions can look things up in ERZA.

### What the switch does

`UserHarness` (`service.ts`) has `status`, `enable`, `perProject` and `disable`. It has three modes, `user`, `projects` and `off`, and changes two places, both for Claude Code only:

1. An MCP server registered under the name `config.userMcpName` (`ACC_USER_MCP_NAME`, default `erza`). It runs `mcp-server/user-tools.ts` with `config.nodePath` and the environment `ACC_HOST`, `ACC_PORT`, `ACC_DATA_DIR` and `ERZA_USER_LEVEL=1`. In mode `user` it is registered at user scope, so every session sees it. In mode `projects` it is registered at local scope, once in each folder that should have it. ERZA does not write Claude's configuration file; it calls the Claude Code CLI.
2. A block in the user's `CLAUDE.md` (`config.userClaudeMd`, `ACC_USER_CLAUDE_MD`; by default the one in the Claude folder in the home directory), between the markers `<!-- erza:start -->` and `<!-- erza:end -->` (`block.ts`). The block is a short "My projects (ERZA)" section telling the agent to call `list_projects` first, to prefer `search_everything` or `project_knowledge_search` before grepping other repositories, and to report instead of retrying when ERZA is not running. Everything outside the markers is left byte for byte. Only mode `user` writes the block; the per-project mode removes it, since it would tell every session about tools it lacks.

### The CLI it calls

`registration.ts` builds the arguments and `cli.ts` runs them with `execFile` (timeout `ACC_USER_HARNESS_TIMEOUT_MS`):

```
claude mcp add <name> --scope user -e ACC_HOST=... -e ACC_PORT=... -e ACC_DATA_DIR=... -e ERZA_USER_LEVEL=1 -- <node> <mcp-server/user-tools.ts>
claude mcp remove <name> --scope user
claude mcp add <name> --scope local ...      run in the project folder
claude mcp remove <name> --scope local       run in the project folder
```

Claude Code keys a local-scope server by the folder it was added from, so the local commands run with that folder as the working directory (`RunCli` takes a `cwd`).

The executable is found with `resolveExecutable(config.claudePath, 'claude')` (`ACC_CLAUDE_PATH` or PATH). If it is missing, enabling fails with HTTP 409 and says how to install it.

### State and flow

- `status` reads Claude's own file (`config.claudeConfigPath`, `ACC_CLAUDE_CONFIG`; read only, never written) for the server entry and the `CLAUDE.md` file for the block. The server is `present`, `absent`, `changed` (another command, path or environment) or foreign (the name is used by a server without `ERZA_USER_LEVEL=1`). The block is `absent`, `present`, `changed` or `unbalanced` (markers that are not exactly one pair).
- For each registered project whose folder exists, `status` also reads the local-scope entry in the same file and reports `on` or not in `projects`. The mode is `user` when the user-level server is present or changed, `projects` when only some project has a local one, and `off` otherwise.
- The overall state is `on` (server and block present), `off` (both absent), otherwise `drifted`. A foreign server with no block counts as `off`. In mode `projects` the state is `on`, and `status` notes any project not set as the per-project choice says.
- `enable` refuses on an unbalanced block or a foreign server name. If an ERZA server is already registered it removes it, adds it again, then writes the block. If writing the file fails, it removes the server again. Only after the user-level server is in does it remove the local-scope entries, so a failed add never leaves a project without tools.
- `perProject` turns the tools on in the folders of `general` (non-code) projects and off in the folders of `software` projects. A project whose folder is gone, or whose entry under that name is foreign, is skipped. Each project is set in turn; if any fails, the user-level server and block are left as they were and the call answers 502 with what failed. Only when every project is set does it remove the user-level server and the block.
- `disable` removes the user-level server and every local one (needs the CLI), then the block.
- Changes run one at a time (`serial`), because two at once would interleave the CLI's writes to Claude's configuration file. Each writes an Activity row (area `mcp`, actor `person`): "user-level tools turned on", "tools set per project" or "user-level tools turned off".

### Routes

`userHarnessRoutes` (`routes.ts`):

| Route | Purpose |
|---|---|
| `GET /api/user-harness` | Current `UserHarnessStatus`: state, server and block parts, names and paths, CLI found, a note. |
| `POST /api/user-harness/enable` | Turn on at user level. |
| `POST /api/user-harness/per-project` | On in non-code projects, off in software projects. |
| `POST /api/user-harness/disable` | Turn off. |
| `POST /api/user-tools/:tool` | What the user-level server calls. |

`POST /api/user-tools/:tool` takes a route name matching `^[a-z][a-z-]*$`, refuses `handoff` with HTTP 403, answers 409 if the personal space does not exist yet, and otherwise forwards the request through the whole app to `/api/projects/<personal id>/tools/personal/<tool>`. Going through `app.fetch` means the guard, token check and error handler apply as they do for any call.

### `user-tools.ts`

It registers only the personal tools whose annotations say `readOnlyHint: true`: a small wrapper around `McpServer.registerTool` drops the others. That leaves `list_projects`, `recent_conversations`, `project_knowledge_search` and `search_everything`; `hand_to_project` is not registered. Its `bridge` function posts to `/api/user-tools/<tool>`, with the `personal/` prefix removed from the route name, using the same token file. When the bridge cannot be reached it answers "ERZA is not running; start it with npm start." The server's MCP name is `erza-user-tools`.

The user-level server therefore sees projects through the personal space's rules: projects excluded from memory are left out, and a paused memory shares no conversations.
