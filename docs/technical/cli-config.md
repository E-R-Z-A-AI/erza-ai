# CLI, lifecycle and configuration

The command line is a client of the running bridge. This page covers how it works, how ERZA updates, restarts, backs up and restores itself, how settings are read and described, and where the security boundary sits. For the commands as a user sees them, see [Command line](../cli.md), [Start, stop, back up and update](../lifecycle.md) and [Configuration](../configuration.md).

## The CLI

`cli/main.ts` is run by `npm run erza -- <command>` (`package.json` script `erza`). It loads the same environment as the bridge (`server/src/load-env.ts`), parses arguments with `node:util` `parseArgs`, looks the command up in a table, and exits with the command's code.

| File | Role |
|---|---|
| `cli/main.ts` | The command table, the shared options, error handling. |
| `cli/api.ts` | `Api`: loads config, reads the token, `get`, `post`, `put` and `delete` against the bridge, and the exit codes. |
| `cli/context.ts` | The `Command` type, the option names, `UsageError`, `need`. |
| `cli/refs.ts` | Resolves `--project`, a skill or a connection from an id or a unique name. |
| `cli/help.ts` | The text printed by `help`. |
| `cli/commands/` | One file per command: `status`, `inbox`, `projects`, `skills`, `mcp`, `knowledge`, `memory`, `personal`, `schedules`, `settings`, `sessions`, `doctor`, `stop`, `update` (with `restart`), `backup` (with `restore`) and `autostart`. |

`Api.call` sends `x-acc-token` with the token read from the file `token` in the data folder (`loadConfig().dataDir`). If the file is missing, or the connection is refused, it fails with `EXIT.notRunning`. A bridge that listens on every interface is reached on `127.0.0.1`. A bridge answer that is not 2xx becomes a `CliError` with the bridge's `error` text.

Exit codes (`EXIT` in `cli/api.ts`): 0 ok, 1 error, 2 not running, 3 session failed, 4 session cancelled.

### What goes through the bridge, and what does not

Most commands call the bridge's ordinary routes, so they get the guard, validation and audit of any other caller. The CLI does not add a second way to do something: approvals, trusting or removing MCP connections, removing projects and editing approval policies have no CLI command.

| Command | Bridge routes | Works with the bridge stopped |
|---|---|---|
| `status` | `/api/health`, `/api/lifecycle/version` | no |
| `inbox` | `/api/inbox` | no |
| `projects`, `skills`, `mcp`, `memory`, `schedules` | `/api/projects`, `/api/skills`, `/api/mcp/connections`, `/api/memory`, `/api/schedules` | no |
| `knowledge search` | `/api/projects/:id/knowledge/search` | no |
| `settings` | `/api/settings`, `/api/settings/:key` | no |
| `sessions`, `personal` | `/api/sessions...`, `/api/personal`, `/api/health` | no |
| `stop` | `POST /api/lifecycle/stop` | no |
| `update`, `restart` | `POST /api/lifecycle/update` or `/restart`, then polls `/api/lifecycle/version` | no |
| `doctor` | `/api/lifecycle/checks`, `/api/lifecycle/version` | yes: falls back to local checks |
| `backup`, `restore` | none | yes |
| `autostart` | none | yes |

The commands that work offline import `server/src/features/lifecycle/local.ts`, which re-exports only the parts of the lifecycle feature safe to run while the bridge is stopped: the checks, backup and restore, the autostart script, and `lastOutcome` (the last restart result in the update log). It starts no service.

`erza sessions start --wait` polls the session every `ACC_CLI_POLL_MS` and returns exit code 3 or 4 when the session ends failed or cancelled.

## Lifecycle

All of it lives in `server/src/features/lifecycle`; its routes are under `/api/lifecycle`.

| Route | Purpose |
|---|---|
| `GET /api/lifecycle/checks` | The health checks (`CheckResult` rows) with the bridge's own facts: models resolved, audit chain, schedule problems. |
| `POST /api/lifecycle/stop` | Stop the bridge; refuses while sessions run or an approval waits unless `force`. Answers 202. |
| `GET /api/lifecycle/version` | What the bridge started from compared with the folder on disk (`VersionStatus`); `?fresh=1` forces a new comparison. |
| `POST /api/lifecycle/update`, `POST /api/lifecycle/restart` | Start an update or a restart. Local host only (`allowedHost`), refused while busy unless `force`. |
| `GET /api/lifecycle/update` | Progress of the current or last run since the bridge started. |

### Update and restart

`Updater` (`update.ts`) runs the same steps for the app and the CLI, one run at a time. `STEPS` holds them: an update is `backup`, `build`, `check`, `restart`; a restart is `check`, `restart`.

| Step | What it does |
|---|---|
| `backup` | `createBackup` of the data folder (see below). |
| `build` | Runs Vite in the repository (`node_modules/vite/bin/vite.js build`) into a temporary folder, so the served page is not touched. |
| `check` | Runs `node server/src/main.ts --check`, which builds the services and the app over a scratch folder and prints one line; a failure leaves the running bridge untouched. |
| `restart` | Swaps the built page into `ACC_WEB_DIST` (moving the old one aside first), starts a detached helper, and asks the bridge to stop. |

`begin` refuses before doing anything when sessions are running or an approval waits (`busy`), when a run is already under way, or, for an update, when `package-lock.json` differs from what `node_modules` was installed from; ERZA never runs `npm install`. When the folder holds the code already running, it answers `nothing`. Progress and outcome go to the update log (`ACC_UPDATE_LOG`, by default `update.log` in the data folder), and a failed run is audited.

The helper is `restart-helper.ts`, started detached just before the bridge stops. It imports nothing that loads settings. It waits for the port to be free, starts `main.ts` again in the same folder with the same environment plus `ERZA_RESTARTED_AS` and `ACC_NO_OPEN=1`, with output going to `ACC_UPDATE_OUTPUT_LOG` (`erza-output.log`), then polls until the new bridge answers, and writes a `RESULT` line to the update log. `VersionWatch` (`version-watch.ts`) reads the last result with `lastOutcome`, so the new bridge can say whether it came back from an update or a restart. The version comparison itself is in `version.ts` and `version-read.ts`, and `build-stamp.ts` reads the stamp the page build writes.

### Backup and restore

`createBackup` (`backup.ts`) copies the data folder to a dated folder (prefix `erza-backup-`) with a `manifest.json` (`BackupManifest`: counts, whether it is full, what was left out, the data format). It always leaves out the token, the worktrees folder and the voice folder; unless `full`, it also leaves out `knowledge`, the skill vectors file and the restore points. By default the target is beside the data folder (`ACC_BACKUP_DIR`), and the newest `ACC_BACKUP_KEEP` backups are kept. A backup cannot go inside the data folder.

`restoreBackup` refuses when a backup sits inside the data folder, keeps the data it replaces as a folder named `erza-before-restore-<time>` in the backup folder, and copies the backup back without its manifest. The CLI tells the person to stop ERZA first.

### Start-up checks and housekeeping

- `data-folder.ts`: `prepareDataFolder` and the data format marker described in the [Architecture overview](architecture.md).
- `retention.ts`: `cleanupOnStart` removes half-written temporary files left by an interrupted `Store` write, leftover voice recordings, and the oldest session histories beyond `ACC_SESSION_HISTORY_LIMIT`.
- `checks.ts`, `prerequisites.ts`, `probes.ts`: the checks behind `erza doctor` and `GET /api/lifecycle/checks` (for example the `env-file` check that warns about `ACC_` names in `.env` that `.env.example` does not list, outside the model and service families). `machineProbes` runs the real probes; tests substitute fakes through the `CheckEnv` interface.
- `supervisor.ts`: starts and watches the programs named in `ACC_SERVICES`; see [Models and local services](models-services.md).
- `autostart.ts`: builds the PowerShell script that registers or removes a Windows scheduled task running `npm start` at sign-in; `shared/open-browser.ts` opens the pairing link at start and for `erza open`.

## Configuration

### One typed config object

`server/src/shared/config.ts` and the area files in `server/src/shared/config/` are the only place that reads `ACC_*` environment variables. `loadConfig(env)` composes the areas into the `Config` type declared in `config.ts`: every setting has a type and a default in its area file (`config/parse.ts` holds the shared parsers), and an invalid value throws an error that names the variable. `server/src/boot.ts` calls it first so a bad value stops the start with one line. Features receive `Config` (or the part they need) by injection and do not read the environment.

The helpers that parse values (`int`, `flag`, the `note(...)` calls for choices and fractions) also record what kind each key is and its default. `configKeys()` returns that list; it is what the Settings screen, the CLI `settings` command and the doc generator use.

### Layers

| Order | Source | Notes |
|---|---|---|
| 1 | Process environment | A variable already set wins over `.env`. |
| 2 | `.env` in the repository root | Loaded by `server/src/shared/env-file.ts`. `npm run setup` creates it from `.env.example` when it is missing. |
| 3 | Saved settings, `settings.json` in the data folder | Written by the Settings screen and `erza settings set`; applied over the environment by `applySaved` in `server/src/shared/saved-settings.ts`. A saved value that is no longer settable or that the parser refuses is skipped with a warning, so an old value cannot stop ERZA from starting. |

`server/src/load-env.ts` runs these layers and keeps `ENVIRONMENT` (layers 1 and 2) so that Reset on the Settings screen knows what to go back to. `createServices` receives both, and `SettingsService` (`server/src/features/settings/service.ts`) keeps the live environment in step with saved values so that programs started later read the same settings.

### Describing a setting

`server/src/shared/config-keys.json` holds one row per setting: a string, or an object with `text` (the description) and optional fields.

| Field | Effect |
|---|---|
| `default` | The default shown for a setting, used by the generator in place of the one it reads from `config.ts`, and by the Settings screen when the config declares none. |
| `atStart` | The setting is applied only after a restart; the screen shows it as pending. |
| `locked` | The setting is not changeable from the screen or the CLI; the text says why. |
| `hidden` | The value is not shown on the screen; the text says why. |
| `settable` | Lets a free-text setting be changed from the app (otherwise only typed settings are). |
| `plain` | The group, order and plain label the Settings screen uses, and labels for the options of a choice. |

Names in a family are described once with a placeholder: `ACC_MODEL_<CATEGORY>_...` and `ACC_SERVICE_<NAME>_...`.

### Generated documentation

`scripts/gen-config-doc.ts` writes `docs/configuration.md` from `config.ts` and `config-keys.json`. `node scripts/gen-config-doc.ts` writes it; `--check` exits 1 when it is out of date. `tests/unit/guide-docs.test.ts` fails when the file differs from the generator's output, and when a setting the config reads is missing from the page. Do not edit `docs/configuration.md` by hand.

`.env.example` lists the settings by group, each commented out at its default, for a person to copy into `.env`.

### Settings API

`server/src/features/settings/routes.ts`: `GET /api/settings` (the list, with each value's source, and machine facts), `PUT /api/settings/:key` and `DELETE /api/settings/:key` (reset). A setting with `atStart` answers that it applies after a restart; a change is audited. A change that would make new chats start with permissions bypassed asks for confirmation (`bypassed` in `createServices`).

## The security boundary

The details and the user-facing wording are in [How ERZA keeps you safe](../security.md). The mechanisms in code:

| Mechanism | Where |
|---|---|
| Listens on loopback by default | `ACC_HOST` default in `server/src/shared/config.ts`; `server/src/main.ts` passes it to `serve`. |
| Host header must name this computer | `allowedHost` in `server/src/shared/security.ts`. |
| Per-start token, a scoped session token or a paired-browser cookie on every `/api/` route; the token compared in constant time | `guard`, `tokenMatches`, `TOKEN_HEADER`, `cookieAuthed` in `security.ts`; token issued by `Store.issueToken`; cookies by `BrowserAuth` (`features/auth/pairing.ts`). |
| Origin allow-list and cross-site refusal | `guard`; origins from `allowedOrigins` in config (the bridge's own address, the dev server's, `ACC_ALLOWED_ORIGINS`, and `https://` remote hosts). |
| Response headers and a content security policy for pages | `guard`. |
| Paths stay inside registered folders | `resolveInside`, `readText`, `isWithin` in `server/src/shared/paths.ts`. |
| A fixed list of kit commands, never a command from a request | `OPERATIONS` in `server/src/features/harness/workflow.ts`; see [The Harness Kit integration](harness-kit.md). |
| Secrets hidden in output and stored encrypted | `server/src/shared/redact.ts`; `server/src/features/api-providers/vault.ts`. |
| Untrusted text fenced and scanned | `server/src/shared/untrusted.ts`, `server/src/shared/scan.ts`. |
| Tamper-evident Activity log | `server/src/features/audit/log.ts`. |
| Update and restart only from this computer | `allowedHost` check in `server/src/features/lifecycle/routes.ts`; the remote gate refuses them even with `ACC_REMOTE_FULL=1`. |

### Remote mode

Remote access is off unless `ACC_REMOTE_HOSTS` names hosts. `remoteHosts` in `server/src/shared/remote.ts` accepts only exact host names (no wildcards, no IP addresses, no `localhost`, nothing that names Funnel or public access) and throws otherwise. The bridge still listens on loopback; `tailscale serve` carries the traffic.

`remoteGate`, installed inside `guard`, handles requests whose Host header is one of those hosts, and any request that carries a header a proxy adds (`x-forwarded-*`, `forwarded`, `tailscale-*`). `tailscale serve` picks its route by the TLS name and forwards the Host its client sent, so a Host that names loopback does not prove a request is local. In order, it refuses (HTTP 403, audited with area `remote`):

1. A forwarded request whose Host is not one of `ACC_REMOTE_HOSTS`.
2. A request with the Tailscale Funnel header (`tailscale-funnel-request`).
3. A request without the Tailscale login header (`tailscale-user-login`), which `tailscale serve` sets from the signed-in peer.
4. A login that is not in `ACC_REMOTE_USERS`, when that list is set.
5. Unless `ACC_REMOTE_FULL=1`, any write that is not on the allowlist `REMOTE_ALLOWED` (session approve, deny, continue and cancel, document search, inbox dismiss). GET and HEAD reads pass. Of the allowed routes, a request that also matches a rule in `REMOTE_DENIED` is still refused: always-allow, a command ERZA flagged as dangerous, continuing a team lead, or bypassed permissions. The two lists in `server/src/shared/remote.ts` are the source of truth; read the file rather than a copy of it.

The same token check applies after the remote gate. For each signed-in user, the first accepted request in every `ACC_REMOTE_AUDIT_MS` window is written to the Activity log.

A hook in `createApp` gives the gate two facts only the sessions know: whether a session leads a team, and whether an approval is flagged dangerous.
