# Running ERZA: install, start, stop, back up, update, remove

## Commands

| Command | What it does |
| --- | --- |
| `npm install` then `npm run setup` | Checks prerequisites and prints an install hint for each missing one. Creates `.env` from `.env.example` if there is none (it never overwrites one). Builds the web app when it is missing or older than its sources. Safe to run again. |
| `npm start` | Reads `.env` (a variable already set in the environment wins), starts the managed local services, starts ERZA, prints the address and opens the browser (`ACC_NO_OPEN=1` turns that off). Ctrl+C stops everything it started; a second Ctrl+C stops at once. |
| `npm run erza -- doctor` | One line per check: PASS, WARN, FAIL or SKIP, with what to do. Exits with 1 when something FAILs. Works whether ERZA is running or not. |
| `npm run erza -- stop [--force]` | Stops a running ERZA cleanly. It refuses while chats run unless you pass `--force`. Works only on this computer. |
| `npm run erza -- update [--force]` | Takes up the newer ERZA in its folder and restarts it on the same port. See [Updating](#updating). |
| `npm run erza -- restart [--force]` | Checks that ERZA starts, then stops and starts it again. |
| `npm run erza -- backup [--out <dir>] [--full]` | Copies the data folder into a dated folder with a `manifest.json`. Knowledge indexes are left out because they rebuild; `--full` keeps them. The structured database is kept as a dump, `structured.tar.gz`, never as its live files, and comes back on the first start after a restore. By default the copy goes in `ACC_BACKUP_DIR`, which keeps the newest `ACC_BACKUP_KEEP`. |
| `npm run erza -- restore <dir>` | Puts a backup back. ERZA must be stopped first. The data it replaces is kept as `erza-before-restore-<date>` in `ACC_BACKUP_DIR`. |
| `npm run erza -- autostart on\|off\|status` | A Windows scheduled task, for your account only, that runs `npm start` in a minimised window when you sign in. |

## Managed local services

Name the services in `ACC_SERVICES`. For each one, set `ACC_SERVICE_<NAME>_CMD`, `_ARGS`, `_CWD` and `_HEALTH_URL`; `.env.example` has a whisper.cpp example. When you run `npm start`, ERZA:

- starts each service unless something already answers at its health address;
- waits up to `ACC_SERVICE_START_TIMEOUT_MS` for it to answer;
- restarts it after a crash, waiting `ACC_SERVICE_BACKOFF_MS` at first, longer after each crash, up to `ACC_SERVICE_BACKOFF_MAX_MS`;
- gives up after `ACC_SERVICE_RESTART_LIMIT` crashes in a row;
- stops it when ERZA stops.

ERZA does not start Ollama, which runs as its own app. `doctor` checks that Ollama answers and has the configured models.

## What happens at each start

ERZA checks each of these at start. A bad setting, a port already in use, or a data folder it cannot write stops the start with one sentence and exit code 1.

- **Data format.** The data folder carries `data-version.json`. An older ERZA refuses data written by a newer one.
- **Leftovers.** ERZA removes half-written files, leftover voice recordings, expired skill-merge drafts, knowledge indexes of removed projects, and chat histories beyond `ACC_SESSION_HISTORY_LIMIT`.
- **Separate copies.** Leftover copies (worktrees) are listed on the Projects page and never deleted automatically.
- **Interrupted work.** Chats that were running when ERZA stopped show as interrupted. Missed schedules catch up within `ACC_SCHEDULE_CATCH_UP_MS`.
- **Activity log.** The log rotates at `ACC_AUDIT_ROTATE_BYTES`.

## Updating

ERZA records at start which commit it runs, whether its folder had uncommitted changes, and which commit its page was built from. When its folder holds something newer (your own commits, a `git pull`), the app, `erza status` and `erza doctor` say so.

To take it up, press **Update and restart** in the app (Settings, This computer) or run `npm run erza -- update`. Both:

1. refuse while a chat runs or an approval waits, unless you confirm cancelling them (`--force`);
2. stop if `package-lock.json` differs from what `node_modules` was installed from: run `npm install` first;
3. back up the data folder, as `npm run erza -- backup` does;
4. build the page aside;
5. run `node server/src/main.ts --check` against the code on disk: it loads the settings and builds every service over an empty scratch folder, without listening and without writing to the data folder. If it fails, the running ERZA and its page are left as they were;
6. stop ERZA and hand over to a helper that waits for the port, starts ERZA again from the same folder with the same environment, and writes the outcome to `update.log` in the data folder.

The restarted ERZA is no longer a child of the terminal you started it from: what it prints goes to `erza-output.log` in the data folder, and `npm run erza -- stop` stops it. With autostart on, nothing starts twice: the scheduled task runs only when you sign in, and ERZA refuses to start on a port already in use.

After a `git pull` that changes dependencies: `npm run erza -- backup`, `npm install` in ERZA's folder, then `npm run erza -- update` (or stop ERZA and run `npm start`). Use `npm install`, not `npm ci`: `npm ci` deletes `node_modules`, which the running app is using. If the new code fails its start check, the running version stays.

### In the installed app

The installed app checks its update feed (`ACC_DESKTOP_UPDATE_URL`, `https` only) at start and every `ACC_DESKTOP_UPDATE_CHECK_HOURS`, and only shows what it found; `ACC_DESKTOP_UPDATES=off` stops the checks. **Check for updates** in the tray icon checks at once. **Update and restart** then:

1. refuses while a chat runs or an approval waits, unless you confirm cancelling them;
2. backs up the data folder;
3. downloads the new installer and deletes it unless its SHA-512 matches the feed and it is signed by the same publisher as the running app;
4. closes ERZA, installs the new version, checks that it starts, and starts it on the same port with the same data. If any of that fails, the version before is put back and started, and Settings says what happened (also in `update.log`).

A build that is not signed (a test build) never updates itself: it shows the new version with a download link, and its version line in Settings says it is a test build.

## Uninstalling

**The installed app:** remove ERZA in Windows Settings, Apps. It asks once whether to delete your ERZA data as well (default No); a silent uninstall (`/S`) keeps it unless given `--delete-erza-data`. Either way it removes the app, its shortcuts, Start with Windows, the `erza` entry on PATH and the `ERZA` scheduled task, and never touches your project folders.

**A checkout:**

1. Run `npm run erza -- autostart off`.
2. Stop ERZA.
3. Delete this folder.

These stay on disk until you delete them yourself:

- the data folder (`ACC_DATA_DIR`, by default `%LOCALAPPDATA%\agent-command-center`), which holds projects, chats, memory, schedules, keys protected for your Windows account, and indexes;
- the backups beside it (`<data folder>-backups`);
- the general-project folders under `ACC_PROJECTS_HOME`;
- your repositories, including any kit files installed into them.

ERZA never changes the Claude Code, Codex or Ollama installations.
