export const HELP = `erza - command line for ERZA (npm run erza -- <command>); most commands need it running (npm start)

  erza doctor                          health report, with or without ERZA running; exit 1 on FAIL
  erza open                            open ERZA in your browser (ERZA opens it itself; no link is printed)
  erza stop [--force]                  stop the running ERZA; --force also cancels running sessions
  erza update [--force]                take up the newer ERZA in its folder: back up, build, check, restart
  erza restart [--force]               check that ERZA starts, then stop and start it again
  erza backup [--out <dir>] [--full]   copy the data folder (knowledge indexes only with --full)
  erza restore <dir>                   put a backup back; ERZA must be stopped; the replaced data is kept
  erza autostart on|off|status         start ERZA when you sign in to Windows
  erza status
  erza inbox                           what is waiting for you, newest first
  erza projects list | add <path> | create <name> [--home <dir>]
  erza skills search <text> | show <skill> | enable|disable <skill> --project <p>
  erza mcp list | test <connection>
  erza knowledge search <text> --project <p>
  erza memory show | remember <text> [--kind fact|decision|preference] [--project <p>]
                                       remember proposes: you accept it in the app before agents read it
  erza schedules list | run <id>
  erza settings list [<text>] | get <KEY>      read only; change settings in the app
  erza sessions start --project <p> (--prompt <text> | --prompt-file <file>) [--provider <id>] [--mode <m>] [--wait]
  erza sessions list [--project <p>] | show <id> | cancel <id>
  erza personal [<session id>] (--prompt <text> | --prompt-file <file>) [--provider <id>] [--wait]
                                       a new conversation in the personal space, or the next turn of one

Options
  --project <p>  a project id or its unique name
  --json         print the API response as is
  --wait         sessions start, personal: wait for the end and print the final result
  --provider     default: the first provider the bridge reports
  --out <dir>    backup: where to write it (default ACC_BACKUP_DIR, beside the data folder)
  --full         backup: also keep the knowledge indexes, which are otherwise rebuilt
  --force        stop, update, restart: cancel running sessions instead of refusing

Exit codes: 0 ok, 1 error, 2 bridge not running, 3 session failed, 4 session cancelled.

The token file this command line uses is limited by the server, not only by this program. It can read, and it can make
the writes listed above and nothing else. It is refused, with "Do this in the ERZA page": approving or denying, settings,
approval policy, command rules, trust, permissions and limits, MCP connections and tools, workflow approvals, accepting
memory, pairing a phone, minting a browser session, deleting projects. Registering a folder, update and restart stay
available. ACC_CLI_FULL=1 in .env lifts this limit; it is logged at every start. A session started from here that needs
an approval waits for you in the app; undecided, it is denied at the timeout.
`;
