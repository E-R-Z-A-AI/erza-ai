# Command line

Run every command from the ERZA folder as `npm run erza -- <command>`. The `--` passes the rest to ERZA.

## Run ERZA

| Command | What it does |
|---|---|
| `npm install`, then `npm run setup` | Checks the prerequisites and prints how to install any that are missing, creates `.env` from `.env.example` if there is none, and builds the web app when it is missing or out of date. Safe to run again. |
| `npm start` | Reads `.env` (a variable already set in the environment wins), starts the managed local services, starts ERZA and opens your browser through a one-time pairing link (also printed in the log). `ACC_NO_OPEN=1` skips the browser. Ctrl+C stops everything it started; a second Ctrl+C stops at once. |
| `npm run erza -- doctor` | One line per check: PASS, WARN, FAIL or SKIP, with what to do. Includes **Executor sandbox** (whether Docker answers and the sandbox image is present, which unattended runs that write need) and **Data leaving this computer**. Works whether ERZA is running or not; exits with 1 when something fails. |
| `npm run erza -- open` | Asks the running ERZA to open your browser through a one-time pairing link (`ACC_PAIRING_TTL_SECONDS`); ERZA opens it itself and the command prints no link, because the token file may not hand out a pairing code. The browser then holds a chat cookie (`ACC_BROWSER_SESSION_HOURS`). The page itself never contains a token; a browser that is not paired is told to run this. `--no-launch` and `--device` are refused: pair a phone from the page (Settings), or copy the link from the terminal where ERZA started. |
| `npm run erza -- stop [--force]` | Stops a running ERZA cleanly. Refuses while chats run or an approval waits, naming them, unless `--force`, which cancels them. Works only on this computer. |
| `npm run erza -- update [--force]` | Takes up the newer ERZA in its folder, with the same steps as **Update and restart** in the app: back up the data folder, build the page, check that the new code starts, then stop and start again on the same port. Each step is printed and written to `update.log` in the data folder. Refuses like `stop`, and stops early when `npm install` is needed. A failed check leaves the running ERZA untouched. Afterwards ERZA runs in the background and prints to `erza-output.log` in the data folder. |
| `npm run erza -- restart [--force]` | Checks that the code starts, then stops and starts ERZA again, without backing up or building. For a setting that takes effect after a restart. |
| `npm run erza -- backup [--out <dir>] [--full]` | Copies the data folder into a dated folder with a `manifest.json`. Knowledge indexes are left out because they rebuild; `--full` keeps them. Without `--out`, the copy goes beside the data folder (`ACC_BACKUP_DIR`), which keeps the newest 10 (`ACC_BACKUP_KEEP`). |
| `npm run erza -- restore <dir>` | Puts a backup back. Stop ERZA first. The data it replaces is kept as `erza-before-restore-<date>` in the backup folder. |
| `npm run erza -- autostart on\|off\|status` | A Windows scheduled task, for your account only, that runs `npm start` in a minimised window when you sign in. |

## Work with a running ERZA

These commands talk to the running app with the token in the data folder (restricted to your account). If ERZA is not running, they say so and exit with code 2.

| Command | What it does |
|---|---|
| `status` | What is running, whether a newer ERZA is in its folder, and what needs you. |
| `inbox` | Everything waiting for you, newest first: approvals, memories to keep, skill drafts, scheduled results, setup problems. Each line says what settles it in the app. |
| `projects list` | Your projects. |
| `projects add <path>` | Registers a folder. |
| `projects create <name> [--home <dir>]` | Makes a new general project. |
| `skills search <text>` | Finds skills. |
| `skills show <skill>` | Shows one skill. |
| `skills enable <skill> --project <p>` / `skills disable …` | Turns a skill on or off for a project. |
| `mcp list` | Your MCP connections. |
| `mcp test <connection>` | Tests one connection. |
| `knowledge search <text> --project <p>` | Searches a project's documents. |
| `memory show` | Your profile and remembered entries. |
| `memory remember <text> [--kind fact\|decision\|preference] [--project <p>]` | Proposes something to remember. It waits in the page until you accept it; agents read only what you accepted. |
| `schedules list` | Your schedules. |
| `schedules run <id>` | Runs a schedule now. |
| `settings list [<text>]` | Every setting with its value and where it comes from, or those whose name or description holds the text. |
| `settings get <KEY>` | One setting, as on the [Settings](screens/settings.md) screen. The command line only reads settings; `settings set` and `settings reset` are gone, so change them in the page. |
| `sessions start --project <p> (--prompt <text> \| --prompt-file <file>) [--provider <id>] [--mode <m>] [--wait]` | Starts a chat. With `--wait`, waits for the end and prints the result. |
| `sessions list [--project <p>]` | Chats. |
| `sessions show <id>` | One chat. |
| `sessions cancel <id>` | Stops a chat. |
| `personal [<session id>] (--prompt <text> \| --prompt-file <file>) [--provider <id>] [--wait]` | A new conversation in [Personal](screens/personal.md), opened on first use; with a chat id, the next turn of one of its conversations. |

`--project` takes a project id or its unique name. `--json` prints the API's answer as it is. Without `--provider`, the first runtime ERZA reports is used. Run `npm run erza -- help` for the full list.

**Exit codes:** 0 ok, 1 error, 2 ERZA not running, 3 chat failed, 4 chat cancelled.

## Left to the app on purpose

Approval decisions, trusting MCP servers, adding or removing MCP connections, removing projects and editing the approval policy (the default policy for new projects included) are not available here. A chat started from the command line that needs an approval waits for you in the app; undecided, it is denied at the time limit.

## Example: a chat every morning with Windows Task Scheduler

[Schedules](screens/schedules.md) run inside ERZA. To use Windows Task Scheduler instead, create a task whose action runs, in the ERZA folder:

```
cmd /c npm run erza -- sessions start --project MyProject --prompt-file daily.md --wait
```

ERZA must be running when the task fires, and nobody is there to approve: a request that needs approval is denied when it times out.
