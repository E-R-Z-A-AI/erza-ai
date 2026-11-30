# Settings

How ERZA behaves on this computer. A value you save here wins over `.env` and the environment, goes through the same checks, and is written to [Activity](activity.md).

## Tabs

- **Common**: the settings most people change, in plain words, grouped by what they affect.
- **All settings**: every setting ERZA reads, by the name it has in `.env`, with a search box.

## Common settings

| Group | What you set |
|---|---|
| New chats | The agent and the permission mode a new chat starts with. You can still pick another for each chat. |
| Approvals | What a new project does for each kind of step: **Ask me** or **Allow and log**. Also how long an approval waits before it is denied. |
| Unattended runs and schedules | When a scheduled run or a team helper stops by itself: minutes, steps and cost. Also scheduled runs at once, and failures in a row before a schedule turns itself off. |
| Chats | Chats running at once, and helpers a workflow step may run at once. |
| Knowledge and skills | How agents look things up in a project, how skills are suggested, and whether ERZA suggests memories and skills after a chat. |
| Claude Code everywhere | Where ERZA's read-only tools are on in Claude Code. See below. |
| Appearance | Theme, **Developer tools** (the screens for code projects and setup; on by themselves once a Git repository is added, until you choose), how long a notice stays and how long Undo is offered. Kept in this browser only. |
| This computer | The commit ERZA runs and when its page was built, whether a newer ERZA is in its folder (with **Update and restart**), the data folder, the saved settings file, backups and the tools found. |

Under each setting you see where its value comes from:

| Label | Meaning |
|---|---|
| Default | Nothing sets it, so the built-in default applies. |
| From the environment | Set in `.env` or the environment ERZA started in. |
| Saved here | Saved on this screen. **Reset** goes back to the environment value, or the default. |
| Takes effect after restart | ERZA reads it only when it starts. |
| Restart to apply | Saved, but not in effect until ERZA restarts. The banner above the tabs lists these settings and has a **Restart ERZA** button. |

A project keeps the approval policy it was created with. To change one project, open **Options** in a chat, then **Approvals**.

## Settings a project sets for itself

A setting that a project may set for itself (the monthly budget, how knowledge is searched, iterations and the review limit) shows how many projects do, with a link to each. Changing the default does not change those projects. The default approval tiers apply to projects you add from now on. Project settings shows what one project changes.

## Common tasks

### Start new chats with permissions bypassed

1. Under **New chats**, set **Permission mode for new chats** to **Bypass permissions** (Claude Code) or **Full access, no approvals** (Codex).
2. ERZA asks you to confirm: the agent then acts without asking you, on anything it can reach, in every new chat.
3. Press **Bypass for new chats**, or **Keep asking me**.

Codex full access also needs the project to allow it, under the project's **Approvals**; elsewhere the start is refused. Every chat started this way shows **Permissions bypassed**. If you change the agent and it has no such mode, new chats start in that agent's own default.

### Be asked less without bypassing

- **Allow and log a tier**: under **Approvals**, set a tier to **Allow and log**. Steps of that tier go ahead and are written to Activity. A command ERZA finds dangerous still comes to you, except the soft kinds in a project you marked **Trust agent scripts** (see [Chats](sessions.md#trust-agent-scripts-in-this-project)).
- **Save a command rule**: press **Allow always** on an approval card. A rule covers one plain command in one project; a line joined with `|`, `&&` or `;` is still asked. See [Chats: always allow a command](sessions.md#always-allow-a-command).

### Approve from Telegram

Answer workflow approvals from your phone, with buttons in a Telegram chat. ERZA asks Telegram for new answers itself, so nothing outside can reach ERZA, and no web address has to be opened. WhatsApp can be added later in the same way.

1. In Telegram, open a chat with BotFather, send `/newbot`, and copy the token it gives you.
2. Under **Security and access**, in **Approve from Telegram**, paste the token and press **Save the token**. It is kept in this computer's secret vault.
3. Press **Connect Telegram**. ERZA shows a one-time code and your bot's name.
4. In Telegram, send your bot `/start` followed by the code. The code works once and expires after a few minutes.

From then on every workflow approval arrives in that chat with **Approve** and **Reject**. Only the Telegram account that paired can answer, each button works once, and a button stops working when the approval is answered, expires or has its deadline. An approval that acts outside ERZA asks a second time, repeating exactly what will happen, and only **Confirm** runs it. Rejecting is always one tap. The message shows the consequences first, then the question, cut to a safe length with names masked. The data a step works on stays in ERZA unless you turn on sending step data to the chat; the chat then only says how many fields there are. The message changes to show the outcome. Every answer and every refused tap is written to Activity.

**Unpair this chat** stops every button at once, and a new token can only be saved while unpaired. If Telegram refuses the token, ERZA stops asking and says so here. **Disconnect and forget the bot** also removes the token. If Telegram cannot be reached, approvals stay in ERZA and work as usual. Turn the chat off in Settings, or for some workflows by listing them there.

A chat that waits for your approval of a command or a change arrives the same way (**Chat approvals in Telegram**). A request that asks questions or holds a plan stays in ERZA, where it can be read.

**What the chat may not approve.** Anything that would delete, send or share, pay, or run a command is refused in Telegram by default: its message has only **Reject**, and says to approve it in ERZA on this computer or to turn on its switch. The four switches sit in the **Telegram** group below the card: **Approve deleting from Telegram**, **Approve sending and sharing from Telegram**, **Approve payments from Telegram** and **Approve running commands from Telegram**. Each is a risky setting: it asks you to confirm, changes only from the ERZA page on this computer (never from the chat, a phone or the command line's token) and is written to Activity. With a switch on, such an approval still asks a second time, repeating exactly what will happen, the full command included, and only **Confirm** runs it. ERZA decides the kind from the words of the step (the same risk words as Auto, in any form: deleting, sendEmail, an Arabic word with a joined prefix) and from the tool: every shell command, and anything ERZA flagged as dangerous, counts as running code; a tool that reaches outside this computer (MCP, web) counts as sending; publishing, pushing or anything about secrets counts as sending too. Starting work in a project whose agents run commands without asking counts as running code. A command longer than the chat can show in full is never approved there. Keys in a message are masked, and a command keeps the addresses it would fetch.

**News in the chat.** The chat also hears when a chat starts, finishes or stops with a problem, when a board card changes column, and when a workflow run finishes or fails. At most 12 lines an hour are sent; the rest are counted into the next line. Names are cut and keys masked. A project listed as off for the chat sends nothing at all, and its approvals wait in ERZA.

**Commands in the chat.** `/help` says what the chat does. `/pause` stops everything at once: every button stops working, no approval or news is sent, and a tap answers that the chat is paused. The card here then shows **Paused from Telegram**; only **Turn Telegram on again**, on this computer, resumes it, and the open approvals are sent again. Unpairing and pairing again does not lift a pause. Any other text from your account gets the help line, at most once every ten minutes; text from any other account gets no answer, and both are written to Activity without the text. Set **Language of Telegram messages** to Arabic for ERZA's own lines; workflow and chat names stay as you wrote them.

If another program reads updates for the same bot token, the card says so ("Give ERZA its own bot") and Activity records it once. Use a bot made for ERZA only, not the bot of a Telegram connection or of a client.

**Talk with ERZA from Telegram.** Turn on **Talk with ERZA from Telegram** (off by default, a risky setting changed only on this computer and written to Activity) and write to the bot as you write in the Home chat. ERZA answers questions the same way, and a follow-up keeps the last few turns. A request to do something comes back as a message with **Approve** and **Reject**; nothing starts until you tap, even where the Home chat would start an unflagged request by itself after its wait. The rules of the Home chat apply unchanged, and the switches above apply on top: "delete the old logs" is offered as Reject only until **Approve deleting from Telegram** is on, and then asks a second **Confirm** that repeats your whole request. A request to open a screen is answered with "Open ERZA for that". Only the paired account in its private chat is read; what you type is your request, never ERZA's own instructions, and hidden direction marks are removed first.

What you write and ERZA's answers pass through Telegram, which can read them; answers are cut to a set length, keys are masked and links cut to their host. Limits, all settings: the longest message read, messages a minute and a day (kept across a restart), and the longest wait for an answer. Over a limit, or when something fails, ERZA sends one fixed line and no partial answer. A message older than a set age when ERZA reads it (ERZA was off) is not answered. Activity records each answer's kind and lengths, never the text.

**Manual check before release**, on a bot you own: pair, approve a workflow step, send `/pause` and see a tap refused, turn it on again here, see a command approval offered as Reject only, and, with talking turned on, ask a question and ask for a deletion.

### Use ERZA's tools from Claude Code

The **Claude Code everywhere** section adds ERZA's read-only tools (find a project, search a project's files, recent conversations) to Claude Code. Under **Use my projects from Claude Code chats**, choose one:

- **Every chat**: the tools are on in every folder, and a short marked block is added to your Claude Code user instructions file.
- **Non-code projects only**: the tools are on in the folders of your non-code projects, through Claude Code's local scope, and off in software repositories, whose chats then carry no ERZA tool list. No block is added. A line under the choice names the projects it is on in. Choose it again after adding a project to bring it in line.
- **Off**: removes only what ERZA added.

The state shows as **On**, **Off** or **Needs repair**; **Repair** appears when part of it is missing or was edited. The choices are off until Claude Code is found: install it or set its path in Settings. Only Claude Code is covered, not Codex. Outside ERZA the tools cannot change anything.

### Take up a newer ERZA

When ERZA's own folder changes, for example when you commit work in it or run `git pull`, the rail shows **Newer ERZA: N changes** above **Tools ready**, and **This computer** says **A newer ERZA is in its folder: N changes**, with each commit's subject. Nothing is shown while ERZA runs the code in its folder. ERZA looks every minute; **Check now** looks at once.

It also says when the folder has uncommitted changes, when the page build is older than the code, and when `package-lock.json` differs from what `node_modules` was installed from. In that last case **Update and restart** is off: run `npm install` in the ERZA folder first. ERZA never installs packages for you.

1. Press **Update and restart**. If a chat is running or an approval is waiting, ERZA names them and asks whether to cancel them; **Keep them running** changes nothing.
2. ERZA backs up the data folder, builds the page aside, and checks that the new code starts, without stopping anything. Each step shows as it happens and is written to `update.log` in the data folder.
3. If the check fails, the error is shown and the running ERZA and its page stay as they were.
4. Otherwise ERZA stops and starts again on the same address. The page loads again by itself and says **ERZA was updated** with the commit it now runs.

After this ERZA runs in the background, not in the terminal you started it from. What it prints goes to `erza-output.log` in the data folder. Stop it with `npm run erza -- stop`. If it does not answer within a minute, the page says where the log is and how to start it by hand, and the next start shows what went wrong.

**Restart ERZA** in the banner does the check and the restart only, for settings that take effect after a restart.

Updating and restarting work only on this computer: never from your phone, and never by an agent without you approving the command.

### Change any setting

1. Open **All settings** and search by name or by what it does. **Show** narrows the list to settings not at their default, those that take effect after restart, or those set in `.env` only.
2. Press **Change**, enter the value and press **Save** (or Enter).
3. A notice says what changed, from what, and whether it is in effect now. Press **Undo** to put it back.

Network addresses, the data folder, phone access, paths and programs cannot be changed here; set them in `.env`. Changes from your phone are refused. Every setting is described in [Configuration](../configuration.md).

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_APPROVAL_CHANNELS`, `ACC_APPROVAL_CHANNEL_NOTICES_PER_HOUR`, `ACC_APPROVAL_CHANNEL_NOTICE_KINDS`, `ACC_APPROVAL_CHANNEL_OFF_PROJECTS`, `ACC_APPROVAL_CHANNEL_OFF_WORKFLOWS`, `ACC_APPROVAL_CHANNEL_PAIR_MS`, `ACC_APPROVAL_CHANNEL_SEND_DATA`, `ACC_APPROVAL_CHANNEL_SESSIONS`, `ACC_CLAUDE_PATH`, `ACC_OWNER_CHAT`, `ACC_OWNER_CHAT_MAX_AGE_MS`, `ACC_OWNER_CHAT_MESSAGE_CHARS`, `ACC_OWNER_CHAT_PER_DAY`, `ACC_OWNER_CHAT_PER_MIN`, `ACC_OWNER_CHAT_REPLY_CHARS`, `ACC_OWNER_CHAT_TIMEOUT_MS`, `ACC_RISK_WORDS`, `ACC_UPDATE_CHECK_MS`, `ACC_UPDATE_OUTPUT_LOG`, `ACC_UPDATE_RESTART_TIMEOUT_MS`, `ACC_USER_CLAUDE_MD`.
