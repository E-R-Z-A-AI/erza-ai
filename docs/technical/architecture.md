# Architecture overview

ERZA is one local server process, the bridge, that serves a web app, answers a command line and starts the agent runtimes. This page lists the processes and how they talk, how the code is laid out, which rules the architecture test enforces, and what lives in the data folder. The other technical pages go deeper: [Server features](server-features.md), [Sessions and runtimes](sessions-runtimes.md), [Knowledge and search](knowledge-search.md), [Models and local services](models-services.md), [Agent tools and the user-level harness](agent-tools.md), [Web app](web-app.md), [The Harness Kit integration](harness-kit.md), [CLI, lifecycle and configuration](cli-config.md) and [Testing](testing.md).

## The processes

```
 browser tab (React app)            terminal
        |                              |
        | HTTP + x-acc-token           | npm run erza -- <command>
        |                              |   (cli/main.ts: HTTP + token from the data folder)
        v                              v
 +------------------------------------------------------+
 |  bridge  (node server/src/main.ts, Hono)             |
 |  one process: guard, routes of every feature,        |
 |  session manager, schedulers, indexes                |
 +--+-----------+-----------+------------+--------------+
    |           |           |            |
    |           |           |            +--> git, PowerShell (kit scripts), claude CLI,
    |           |           |                 Docling, pdftotext, ccusage:
    |           |           |                 child processes with fixed arguments
    |           |           |
    |           |           +--> local model services over HTTP:
    |           |                Ollama, whisper.cpp, any OpenAI-compatible server
    |           |                (optionally started and watched by the bridge's supervisor)
    |           |
    |           +--> runtimes started per session:
    |                  Claude Agent SDK (in the bridge process; it starts the Claude Code executable)
    |                  Codex app-server   (child process, JSON-RPC over stdio)
    |                  ACP agent          (child process, JSON-RPC over stdio)
    |                       |
    |                       | stdio MCP
    |                       v
    |                 ERZA's MCP servers (mcp-server/*.ts), started by the runtime
    |                       |
    +<----------------------+  HTTP + x-acc-token on loopback, token read from the data folder
```

| Process | Entry point | Started by | Talks to |
|---|---|---|---|
| Bridge server | `server/src/main.ts` | `npm start` (`npm run dev` restarts it on change) | Everything below, through its own routes and child processes. |
| Web app | `web/src/main.tsx`, built into `web/dist` | Served by the bridge; in development by Vite (`scripts/dev.mjs`) | The bridge's `/api` routes. |
| CLI | `cli/main.ts` | The person, as `npm run erza -- <command>` | The bridge's `/api` routes. A few commands also work with the bridge stopped (see [CLI, lifecycle and configuration](cli-config.md)). |
| ERZA tools server | `mcp-server/erza-tools.ts` | The runtime of a session that has the connection on | The bridge, by HTTP. |
| User tools server | `mcp-server/user-tools.ts` | Claude Code, from the user's own configuration | The bridge, by HTTP. |
| Claude Code | through `@anthropic-ai/claude-agent-sdk` `query()` in `server/src/features/sessions/providers/claude.ts` | The bridge, per turn | Its own service; ERZA's MCP servers. |
| Codex | `codex app-server` in `server/src/features/sessions/providers/codex-app-server.ts` | The bridge, per session | Its own service; ERZA's MCP servers. |
| ACP agent | the command a profile names, `server/src/features/sessions/providers/acp.ts` | The bridge, per session | ERZA's MCP servers where the agent supports their transport. |
| Local model services | Ollama, whisper.cpp, or any server a provider points at | The person, or the bridge's supervisor when named in `ACC_SERVICES` | Nothing; the bridge calls them. Ollama also embeds document chunks (bge-m3), through its own setting, `ACC_DOCUMENTS_EMBED_URL`. |
| Document and cost tools | Docling (`ACC_DOCUMENTS_DOCLING`), pdftotext (`ACC_DOCUMENTS_PDFTOTEXT`), ccusage (`ACC_COST_CLI`, a script in `node_modules`) | The bridge, as a child process for one run | Nothing; each prints to the bridge and exits. Docling and pdftotext are installed outside the repository (see [Models and local services](models-services.md)). |

### How they talk

- Page to bridge: HTTP with a session cookie, never the token. `erza open` asks `POST /api/pairing` for a one-time code; `GET /pair?code=` (`features/auth`) trades it for an `HttpOnly`, same-site-strict cookie named by port, stored hashed in `browser-sessions.json`. A cookie is valid only where it was paired (local or remote host), and a change made with one must pass a same-origin check. A browser without one is served only a page that says to run `erza open`. Session events are streamed as NDJSON over `fetch` (`GET /api/sessions/:sid/stream`), not `EventSource`, so the header can travel.
- CLI and tools servers to bridge: the same routes with the header `x-acc-token`. The bridge writes a fresh token at every start (`Store.issueToken` in `server/src/shared/store.ts`), keeps it in memory and writes it to the file `token` in the data folder, restricted to the owner's account (`features/auth/token-file.ts`); `cli/api.ts` reads it from there. A session turn's own scoped token (`shared/session-tokens.ts`) works only for that session's tool calls.
- MCP servers to bridge: each tool call is an HTTP `POST` to the bridge with the token read from the same file; the runtime talks to the MCP server over stdio. See [Agent tools and the user-level harness](agent-tools.md).
- Bridge to runtimes: in process for the Claude Agent SDK, JSON-RPC over stdio for Codex and ACP agents (`server/src/features/sessions/providers/stdio-rpc.ts`). Details in [Sessions and runtimes](sessions-runtimes.md).
- Bridge to model services: plain HTTP clients behind `server/src/features/models`; see [Models and local services](models-services.md).
- The guard (`server/src/shared/security.ts`) applies to every request: the Host header must name this computer (or a configured remote host), a request with an `Origin` must come from an allowed origin, a cross-site request is refused, and every `/api/` route needs the token. By default the bridge listens on `127.0.0.1` (`ACC_HOST`, `ACC_PORT`). Remote access and its limits are described in [CLI, lifecycle and configuration](cli-config.md) and [How ERZA keeps you safe](../security.md).

## Code layout

```
contracts/api.ts          the HTTP contract and shared constants; imports nothing
server/src/main.ts       entry point: config, data folder, services, supervisor, scheduler, listen, shutdown
server/src/app.ts        composition root: createServices builds the state, createApp mounts every feature
server/src/shared/       config, store, security, process spawning, paths, text helpers
server/src/features/     one folder per business capability
web/src/main.tsx         entry of the web app
web/src/app/             shell: routing, rail, command palette, the table of screens (views.tsx)
web/src/shared/          API client, request hooks, UI primitives, status words, tokens
web/src/features/        one folder per screen or capability
cli/                     the command line, a client of the bridge
mcp-server/              ERZA's own MCP servers
scripts/                 setup, dev runner, config doc generator, link checker, kit sync
vendor/agent-harness-kit the bundled Agent Harness Kit
docs/                    this guide
tests/                   unit, integration, e2e, runtime, and test support
```

### The composition root

`server/src/app.ts` is the only place where features meet. Two functions matter.

- `createServices(config, store, providers, environment, mirror)` builds every object that holds state, once, over one `Store`. The bridge and the tests share it (`tests/support/app.ts` calls it). Where one feature needs another's data, it is handed a function here, not an import.
- `createApp(deps)` installs the guard and the error handler, mounts the routes of each feature with `app.route('/', xRoutes({...}))`, answers an unknown `/api/*` path with 404, and serves the web app for every other path (`webShell`). Hooks between features are also wired here, for example the restore point taken before each turn (`sessions.onTurnStarting`) and the memory proposer and conversation index after a turn settles (`sessions.onTurnSettled`).

Two helper files at the same level hand features what they may use: `server/src/session-context.ts` (what a session is told and given) and `server/src/assistant-context.ts` (what the assistant may know and do). Every feature, with its routes, stored files and the features it uses, is in [Server features](server-features.md).

### Feature-based layout

The primary boundary is a business capability, not a technical layer. A feature folder under `server/src/features/<name>/` holds its own routes (`routes.ts`), logic and stored data, and an `index.ts` that is its public surface. The web app mirrors this: `web/src/features/<name>/` holds a screen with its state words and components, with an `index.ts` for what other code may import.

A new runtime, screen or setting touches a small, fixed set of places:

- A new runtime is one adapter in `server/src/features/sessions/providers/` and one line in `providers/index.ts`.
- A new screen is a folder under `web/src/features/`, one entry in `web/src/app/views.tsx`, and a guide page under `docs/screens/` registered in `server/src/features/guide/pages.ts`, so its "?" has somewhere to go. `tests/unit/guide-docs.test.ts` fails when a screen has no page.
- A new setting goes in the matching area file under `server/src/shared/config/` (composed by `server/src/shared/config.ts`) with its default, a description in `server/src/shared/config-keys.json`, and `node scripts/gen-config-doc.ts` regenerates `docs/configuration.md`.

### What the architecture test enforces

`tests/unit/architecture.test.ts` scans every `.ts` and `.tsx` file under `server/src` and `web/src`, resolves relative imports, and fails on any of these.

| Rule | Meaning |
|---|---|
| Through the index only | A feature may import another feature (on the same side, server or web) only through that feature's `index.ts`. |
| No cycles | Features do not depend on each other in a cycle. |
| Shared stays below | Files in `server/src/shared` and `web/src/shared` import no feature, no `web/src/app`, and not `app.ts` or `main.ts`. `contracts/` imports nothing at all. |
| No upward imports | A feature never imports `web/src/app/` or `server/src/app.ts` and `server/src/main.ts`. |
| Runtimes named only in adapters | The strings `'claude'` and `'codex'` (in quotes) may appear only in `providers/claude.ts`, `providers/codex.ts` and `providers/index.ts` among the session files, and nowhere in `web/src`. The session manager and the web app learn what a runtime can do from its descriptor. |

Not covered by the test, but the habit of the code: settings come from `server/src/shared/config.ts`, and data from outside is checked where it enters (the harness report against a schema, session history and `projects.json` when read back, provider events by each adapter, stream lines in the browser).

## The data folder

Everything ERZA owns is under one folder: `ACC_DATA_DIR`, or by default `%LOCALAPPDATA%\agent-command-center` on Windows, `~/Library/Application Support/agent-command-center` on macOS and `$XDG_DATA_HOME` or `~/.local/share/agent-command-center` elsewhere (`defaultDataDir` in `server/src/shared/config.ts`). Nothing is kept inside a registered project except what the kit and the agents write there.

`Store` (`server/src/shared/store.ts`) is the JSON layer: a file is written to a temporary name and renamed, so an interrupted write leaves no half file; an unreadable file is renamed aside (`quarantine`) rather than overwritten. `prepareDataFolder` (`server/src/features/lifecycle/data-folder.ts`) checks the folder is writable at start and stamps `data-version.json`; a folder written by a newer data format is refused.

| Path | Holds | Owner |
|---|---|---|
| `token` | The per-start bridge token. Never backed up. | `shared/store.ts` |
| `data-version.json` | The data format number. | `lifecycle` |
| `settings.json` | Values saved on the Settings screen; they win over the environment. | `settings`, read early by `shared/saved-settings.ts` |
| `audit.ndjson`, `.1`, `.head` | The Activity log, its rolled file and the head of its hash chain. Path from `ACC_AUDIT_FILE`. | `audit` |
| `projects.json`, `workspaces.json` | Registered projects and the workspace. | `projects`, `workspace` |
| `sessions/<id>.json` | One file per session record, with its events. | `sessions` |
| `command-rules.json` | Per-project command rules. | `sessions` |
| `agent-profiles.json`, `agent-probes.json` | Agent profiles and their probe results. | `agents` |
| `api-providers.json`, `api-provider-keys.json` | Model providers; keys stored on this PC, encrypted with Windows data protection. | `api-providers` |
| `models.json`, `models-usage.json` | Per-category model settings and consent; usage counters. | `models` |
| `mcp-catalog.json`, `mcp-connections.json`, `mcp-secret-keys.json`, `mcp-secrets.json`, `mcp-prints.json`, `mcp-policy.json` | MCP catalog, connections, header secrets (encrypted on Windows; the plain owner-only file elsewhere), tool-list fingerprints and per-tool rules. | `mcp` |
| `skill-sources.json`, `skill-pins.json`, `skill-sets.json`, `skill-grow-dismissed.json`, `skill-grow-rejected.json`, `skill-merge-outputs.json`, `skill-merge-drafts/` | Skill folders, pins, sets and the state of merging and growing skills. | `skills` |
| `skill-vectors.json` | Skill embedding vectors (`ACC_SKILL_VECTORS_FILE`). Rebuildable. | `skills` |
| `merged-skills/` | Merged skills the person saved (`ACC_MERGED_SKILLS_DIR`). | `skills` |
| `packs.json`, `user-packs.json`, `packs/`, `pack-staging/` | Pack records, the person's own packs, fetched packs and a staging area. | `packs` |
| `schedules.json` | Scheduled runs. | `schedules` |
| `inbox-dismissed.json` | What the person dismissed in the Inbox. | `inbox` |
| `isolation.json`, `worktrees/` | Records of separate copies, and git worktrees made before they moved to `ACC_ISOLATION_DIR` (by default next to the data folder). | `isolation` |
| `restore-points/` | A git object store of restore points (`ACC_RESTORE_DIR`). Left out of a backup unless `--full`. | `restore` |
| `reviews/<hex of project id>.json` | The person's comments on files. | `artifacts` |
| `memory/` | `identity.md`, `settings.json`, `entries/<id>.md`, `proposed.json`, `rejected.json` (`ACC_MEMORY_DIR`). | `memory` |
| `knowledge/<project id>.sqlite` | One search index per project. Rebuildable. | `knowledge` |
| `documents/<project id>/` | The document index of one project: a LanceDB table `chunks.lance` and `manifest.json` (the files read and the embedding model). Rebuildable. Path from `ACC_DOCUMENTS_DIR`. | `documents` |
| `models/` | The cross-encoder's downloaded files (`ACC_DOCUMENTS_MODELS_DIR`). Created on first use. | `documents` |
| `session-search.sqlite` | The index of past conversations (`ACC_SESSION_SEARCH_INDEX`). | `session-search` |
| `personal-handoffs.json` | Work handed from the personal space to a project. | `personal` |
| `trial-marks.json` | The person's marks for the field trial report. | `trial` |
| `kit-drafts.json` | Doc changes drafted from drift findings, waiting or decided. | `kit-numbers` |
| `weekly-reports.json` | The weekly project reports. | `kit-numbers` |
| `usage-counter.json` | Per day counts of screens opened and ERZA tools called. | `usage-counter` |
| `voice/` | Temporary recordings, removed at once and at start (`ACC_VOICE_TEMP_DIR`). | `voice` |
| `codex-local/` | A Codex home for local-model profiles (`ACC_AGENT_LOCAL_CODEX_HOME`). | `sessions` |
| `update.log`, `erza-output.log` | The update log and, after an update or restart, the bridge's output. | `lifecycle` |

Backups go beside the data folder, in `<data folder>-backups` (`ACC_BACKUP_DIR`); the backup leaves out `token`, the worktrees and voice files always, and the knowledge indexes, skill vectors and restore points unless `--full` is given (`server/src/features/lifecycle/backup.ts`). The document indexes and the `models/` folder are not on that list, so a backup copies them.

Settings reach `loadConfig` in this order: the process environment, then `.env` in the repository root (a variable already in the environment wins; `server/src/shared/env-file.ts`), then the values saved in `settings.json`, which win over both (`server/src/shared/saved-settings.ts`, applied by `server/src/load-env.ts`). See [CLI, lifecycle and configuration](cli-config.md).

## Start and stop

`server/src/main.ts` does these things in order: load the environment and validate config (`boot.ts`); prepare the data folder; refuse to start if the port is taken; remove half-written files and old history (`cleanupOnStart`); watch the version of the code on disk (`VersionWatch`); issue the token; build the services; start the service supervisor and the scheduler; start background work (model prewarm, conversation index sync, orphan worktree scan); listen. With `--check` it only builds the services and the app over a scratch folder and exits, which the update flow uses to prove new code starts.

Shutdown (`SIGINT`, `SIGTERM`, window close, or `POST /api/lifecycle/stop`) cancels running operations, stops the scheduler, cancels every active session turn and waits at most `ACC_SHUTDOWN_GRACE_MS`, then stops the supervisor and closes the server. A second signal stops at once.
