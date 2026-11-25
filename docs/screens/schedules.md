# Schedules

Prompts that run on their own as ordinary chats, with your memory, the project's context and its skills. Each run leaves the chat's final text as a draft for you to read. A schedule can instead run the kit's drift check or write a weekly report.

**Runs happen only while ERZA is open, and nobody is there to approve anything.**

## How unattended runs stay safe

- A scheduled run uses a read-only mode: Claude Code **Plan only** or Codex **Read-only sandbox**. A mode that skips approvals is always refused. [Why](../security.md#work-nobody-watches).
- A run that changes files is offered only when ERZA's [executor](../technical/executor.md) can take it: unattended runs turned on, the Docker sandbox chosen, and Claude Code as the runtime. Then Claude Code's other safe modes appear after the read-only ones, and the form says the run changes files. Such a run works in a separate copy of the project, inside the Docker sandbox, with Claude Code's own shell and file writers switched off: it can only run commands on the executor's allowlist and write inside that copy. Before it starts, ERZA checks that Docker answers and the sandbox image is there; if not, the run fails with the reason and starts nothing. Its changes wait under **Changes** in the [Inbox](inbox.md) until you look at them and bring them in; nothing reaches your project by itself.
- Every approval request is denied at once ("Denied: unattended run"). The only exception is a per-tool **Allow** or **Deny** rule on an MCP connection you ticked for the schedule.
- MCP connections are off unless you tick them for the schedule. Servers configured in the runtime itself may still load; ERZA cannot keep those out and says so.
- A new schedule starts turned off. It needs one passing **Run it now** before it can be turned on, and again after you change its project, prompt, runtime, mode or connections.
- No memory proposals are made from scheduled runs.
- Each run in the history shows what it cost, where the runtime reports cost (Claude Code). With a daily schedule budget set, once scheduled runs have spent that much in the last 24 hours the next ones are not started: the run is logged as stopped at its limit with the amount, and the Inbox says so. **Run now** still works.

## Common tasks

### Create a schedule

1. Press **New schedule**.
2. Choose the **Project** and give it a **Title**.
3. Under **What runs**, choose **An agent prompt**, **Kit drift check** or **Weekly report**. The last two have no prompt, runtime, mode or connections: go to step 5.
4. For an agent prompt, write the **Prompt**, choose the runtime and **Mode** (the most restrictive is the default), and tick any **MCP connections for this schedule**.
5. Under **When**, choose **At a time of day** (a time and weekdays; pick one weekday for a weekly run), **Once a month** (a day from 1 to 31 and a time; in a month without that day it runs on the last day) or **Every few hours** (1 to 720 hours). A time of day is read in the schedule's **Time zone**, which starts as your computer's; pick another name (such as `Europe/Berlin`) to follow that zone's clock.
6. Press **Create schedule**.

### Run on an event instead of a timetable

Under **When**, choose **When something happens** and pick the event. The schedule then runs on that event in its own project and has no next time.

| Event | Fires when |
|---|---|
| The git HEAD moves | A commit, checkout or pull changes the project's HEAD. ERZA checks every minute by default ( 0 turns the timed check off) and after any chat chat finishes. |
| The knowledge index syncs | A sync added, changed or removed files. |
| The Inbox changes | An item was dismissed, or a scheduled run left something for you. |
| A chat chat finishes a turn | Scheduled runs are ignored, so a schedule cannot trigger itself. |

A burst of events gives one run: it starts after a quiet time (**Quiet seconds before it runs**, default 30 seconds). An event run follows every rule of a timed one: it needs a passing **Run now** first, the same read-only mode, the stop-after limits, the run limit and the retry wait. If the previous run is still going or no run slot is free, the event is logged as skipped. The run history names the event that started each run. Schedules made before events existed keep their timetable.

To start a schedule from outside ERZA, such as Windows Task Scheduler, a git hook, or another automation tool on this computer, run `npm run erza -- schedules run <id>` from the ERZA folder (`schedules list` shows the ids). It is the same as **Run now**, and works while ERZA is running. See [Command line](../cli.md).

### Kit drift check and weekly report

These run in the background, not as a chat, so a run has no conversation and no **Open chat**. The runtime shows as "ERZA itself, no agent chat".

- **Kit drift check**: runs the kit's drift check on the project. Each finding is drafted as a doc change that waits in the [Inbox](inbox.md) for your approval; nothing is written before you approve. In a project without kit 2.0 the run fails and says to update the kit. The run result says how many findings there were and which were not drafted, and why.
- **Weekly report**: the chat model writes the project's week from git and the kit's numbers, facts only. It is kept for you and never reaches an agent. Read it on the [Dashboard](dashboard.md) under **Kit numbers**.

Both need a chat model, set on [Models](models.md). Like an agent schedule, each can be turned on only after one **Run it now** that passed.

### Turn it on

Press **Run it now** and wait for the run. When it passes, press **Turn it on**.

### Run, pause, edit, delete

- **Run now** starts one extra run.
- **Pause** stops it; **Turn on** resumes.
- **Edit**, then **Save changes**.
- **Delete** removes the schedule; its chats stay.

Open a run under **Run history** with **Open chat** to read the full conversation.

## What the states mean

| Schedule | Meaning |
|---|---|
| Scheduled | On; the next run time is shown. |
| Running | A run is going now. |
| Needs a first run | Run it once before it can be turned on. |
| Paused | Off, by you. |
| Turned off | Off by itself after five failed runs in a row; the last error is shown. |

Times are shown in the schedule's zone, with the zone named when it is not your computer's. On the night the clocks skip the chosen time, the run happens that much later (02:30 becomes 03:30); on the night they repeat it, it runs once, the first time. Schedules made before time zones existed keep your computer's zone.

| Run | Meaning |
|---|---|
| Draft ready | Finished; its final text is waiting for you. |
| Failed, Cancelled | How it ended. A job (drift check, weekly report) that was running when ERZA stopped shows Cancelled, "The app stopped while the job ran." |
| Missed | Its time passed while ERZA was not running. |
| Skipped | The previous run was still going. |

### When a run fails on a blip

A run that fails before the agent did anything, because the network or the provider was briefly unavailable (no connection, a name lookup error, a dropped connection, the provider overloaded or answering 5xx, a rate limit), is tried again after 5, then 15, then 30 minutes, never later than the next scheduled time. Until those tries are used up it does not count toward turning the schedule off. Run history says so: "Trying again at 09:05" on the failed run, "Retried after a connection error: 2 of 3" on the try. A usage or plan limit is not tried again: the run stops, is listed as **limited** (so it shows in the Inbox and the audit log) with the time the limit ends when the provider named one, and does not count toward turning the schedule off. ERZA does not switch the schedule to another agent; that is yours to decide. With automatic handoff on, a run that stopped at its own **Stop after** with its context past the handoff level continues in a fresh chat from its checkpoint, same agent and the same read-only rules, up to a set number of times; the audit log records each one. A run stopped at its own **Stop after** and a run you started with **Run now** are never tried again.

A run missed less than two hours ago runs once when ERZA starts again; older ones are logged as missed. At most two scheduled runs go at once. Team runs cannot be scheduled.

See [Know-how: a daily brief](../know-how.md#a-daily-brief-every-morning) for a worked example.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_EXECUTOR_SANDBOX`, `ACC_EXECUTOR_UNATTENDED`, `ACC_HANDOFF_AT`, `ACC_HANDOFF_AUTO`, `ACC_HANDOFF_AUTO_MAX`, `ACC_HEAD_WATCH_MS`, `ACC_SCHEDULE_BUDGET_USD_PER_DAY`, `ACC_SCHEDULE_EVENT_DEBOUNCE_MS`.
