# Chats

A chat is a conversation with an agent in one project's folder. You watch it live, answer its approvals, and keep, merge or throw away what it did.

## Start a chat

1. Press **New chat**.
2. Type what the agent should do. Enter sends; Shift+Enter starts a new line. An unsent message is kept while you look elsewhere.
3. Optional: press **Options** for the **agent** (Auto unless you choose one), what it may do without asking, the **effort**, **Kind of work** (Explore, Plan, Build, Review, Write), the skills and MCP connections for this chat, and **Work in a separate copy (git worktree)**.
4. Press **Send**. Auto's pick, a risk it found, or a mode that bypasses permissions always shows beside the box, not only in Options.

When a Chat model is set up on [Models](models.md), a quiet **Answer from what ERZA knows** button appears under the box once you have typed something. It puts your draft to [Ask ERZA](home.md#ask-erza) and shows the answer right there, from the project's description, goals, open items and card, your memory and its documents, without starting a chat and without spending an agent's tokens. A short draft that reads like a question gets a hint that ERZA may already know. Beside the answer, **Start a chat instead** sends the same draft to the agent. ERZA never answers by itself in place of a chat: you choose.

The modes come from the runtime:

| Runtime | Modes |
|---|---|
| Claude Code | **Ask before acting** (default), **Accept file edits**, **Plan only**, **Bypass permissions** |
| Codex | **Read-only sandbox** (default), **Workspace write sandbox**, **Full access, no approvals** |
| ACP agent | The agent's own mode; every permission request comes to you. |

A mode that bypasses permissions asks you to confirm first, and the chat then shows **Permissions bypassed**. In Claude Code's bypass mode ERZA still refuses what it never runs (deleting the whole disk or your home folder, a fork bomb, formatting a disk, piping a download into a shell). Codex's full-access mode sends ERZA nothing, so there ERZA cannot stop anything; it is offered only in a project where **Allow Codex full access in this project** is on (under **Approvals**, off by default), and never to a scheduled run.

### Choose how much effort

The **Effort** list under **Options** picks a profile: `light`, `standard`, `deep` or `planner` (they can be edited in Settings). A profile sets how hard the agent thinks and caps its steps, spending and minutes; the caps only tighten the limits already set (the attended and unattended limits), never loosen them. With Auto on, ERZA suggests a profile from the kind of work and any risk it found, and says why; the suggestion applies only until you pick one yourself, and choosing "Effort" (no profile) keeps the runtime's own. It never changes the permission mode. The chat record keeps what you asked for, what the runtime was sent and a note when your level was mapped to the nearest one the model supports.

ERZA adds up what a task costs across its whole handoff chain (a chat and the chats handed on from it); the header shows it as "task: $X across N chats", and a cost a runtime did not report is left out, never counted as zero. When the profile has a budget and the chain's total reaches it, ERZA stops the task itself ("This task reached its $X budget across N chats"), refuses to continue it or hand it off further, and records it in Activity. A cost arrives when a turn ends, so the check runs then; the runtime's own spending limit still applies inside a turn. The header and details also show the model you asked for and the one the runtime reports. When they differ, a warning appears in the conversation and Activity; if the reported model is priced higher in the catalog, the budget is checked again at once. Matching is by name, so a dated form of the same model is not a difference. Plan steps are separate chats and are not yet summed with the plan.

### Speak instead of typing

Press the microphone (**Speak a message**). The recording is turned into text by your transcription service and put in the box. It stops by itself after a pause once you have spoken (1.5 seconds), or if nobody speaks for 8 seconds. This needs a **Recordings to text** service on [Models](models.md) and microphone permission in the browser. The recording is deleted after the call; Activity keeps its size and length, never what was said.

What ERZA does to get Arabic and English technical words right: it sets the language (since guessing on a few seconds of speech often goes wrong), shows whisper a short vocabulary sentence first (so a word like "commit" stays in Latin letters in Arabic speech), and cleans the text afterwards: whisper's markers such as `[BLANK_AUDIO]`, sign-offs it invents over silence, and a word repeated many times. In a noisy room raise the speech loudness level. Turn on **Show words while speaking** to see the words so far while you speak; it is off because the one local whisper is shared, so each partial delays the final text.

### Write the next message while the agent works

While a turn runs, Enter or **Send** queues your message above the box (up to 5); click a queued line to edit it, or its **×** to remove it. When the turn completes, the queued messages go as one reply; if it fails, is stopped or interrupted, or the agent asks for an approval, nothing is sent and you choose **Send now** or **Discard**.

## Answer an approval

A card (on the bubble grey, with a thin amber edge) says **Needs your decision**, the tool, and its risk tier: **Reads files**, **Changes files**, **Runs commands**, **Uses the network** or **External or unknown tool**. Choose:

- **Allow**: this one call.
- **Allow for this chat**: this kind of call for the rest of the chat (when the runtime offers it).
- **Allow this kind for the rest of this chat**: shown only when the flag is one of the two soft kinds (a script the command wrote whose text reads clean, a command built at run time by the project's own kit runner). Later requests in this chat with exactly that kind are allowed and logged. It never covers another kind, another chat or a command that also trips anything else, and it ends with the chat.
- **Deny**.

The agent waits until you answer. Unanswered, the request is denied after 10 minutes and shows **Expired**.

### Set your approval policy

In a new chat, open **Options**, then **Approvals**. For each risk tier choose **Ask me** (the default) or **Allow and log**. Allowing anything beyond reading asks you to confirm. Allowed calls show **Allowed by your policy** and are logged in Activity. Scheduled runs have nobody to ask, so they refuse whatever is set to Ask me.

ERZA decides in this order: a per-tool rule on an MCP connection allows or denies; a command on the never-allowed list is refused; a scheduled run denies; one of your command rules allows; a tier set to Allow and log allows; an earlier **Allow for this chat** allows; otherwise it asks you. A command ERZA finds dangerous skips the command rules and the tier policy, and comes to you; only the soft kinds below can be answered ahead of time. In a run nobody watches that never applies: it is denied.

### Trust agent scripts in this project

Under **Approvals** there is **Trust agent scripts in this project** (off by default, asks you to confirm, logged in Activity as your change). On, and only while **Runs commands** is set to **Allow and log**, a script the command wrote and runs in the same command, when its text (a heredoc, or what `echo` or `printf` wrote) reads clean, goes ahead and is logged as `allowed: trusted project, <kind>` with the sha256 of the command. Inline `python -c` or `node -e` code that shells out, deletes or evaluates text, and scripts ERZA cannot read, still ask. Everything else still refuses or asks: deleting outside the project, secret files, force-push, protected paths, unknown hosts, a command with any other flag, scheduled runs and personas that may not run commands.

Independent of that switch, a command that only calls the project's own kit runner (`.claude/scripts/workflow/workflow` or `workflow.ps1` inside the project, also through `W="sh .claude/scripts/workflow/workflow"; $W ...`) counts as a soft kind wherever **Runs commands** is **Allow and log**. Another command chained after it with `;`, `&&` or `|` (other than more kit calls and plain redirections) falls back to the normal check.

### Always allow a command

When you have allowed the same plain command 5 times in a project, in at least two conversations, and never denied it (in the last 30 days), its card asks once per conversation: "You have allowed this 6 times here. Always allow `npm test` in this project?"

- **Allow always**: allows this call and adds the rule.
- **Not now**: hides the question for this card.
- **Never suggest this**: it is not offered again for this project.

ERZA never offers a command that reaches the network or an outside tool, or one with a web address, a password or key, or a path outside the project. The same suggestions are listed under **Approvals**, below the tiers.

Under **Approvals**, **Commands allowed without asking** lists each rule with when it was added and how often it has answered since; the bin removes one, with **Undo** for a few seconds. You can also type a rule:

- an exact command: `npm test`, `git status`;
- a start followed by anything: `dotnet build …` (or ` *`), or a last word that may go on: `npm run test:*`.

A rule matches only one plain command: anything joined with `&&`, `;` or `|`, redirected with `>` or `<`, or holding `$`, `%`, `*`, backticks, brackets or a second line is asked as usual. A rule never answers a command ERZA finds dangerous, one on the never-allowed list, or one naming a protected place, and never answers in a scheduled run. A rule that is itself dangerous, or that leaves the arguments open after a bare program name and could then cover a dangerous form of it (`git …`, `rm …`, `npm …`), cannot be saved. Each answer shows **Allowed by your rule** in the conversation and is logged in Activity. Adding or removing a rule from your phone is refused, like other policy changes.

## Work in a separate copy

Tick **Work in a separate copy (git worktree)**. The agent works on a new branch from the current commit, in a folder outside your project (in the data folder, under `worktrees`). Your uncommitted changes are not copied. Your own checkout stays untouched.

When the turn ends, **Review changes** in the Inbox opens the chat with its details beside it; **Changes kept apart from your project** shows a diff per file. Then choose:

- **Merge into …**: commits what is pending in the copy, then merges it into your branch: a fast-forward when possible, otherwise a merge commit, but only when git shows no conflicts. If there would be conflicts, nothing changes. The copy and its branch are removed afterwards. Refused while your checkout has uncommitted changes.
- **Keep them on a branch only**.
- **Discard**: deletes the copy and its branch with every change on it (asks first).

Up to 10 copies at once. A copy nothing will clean up appears on [Projects](projects.md#clean-up-an-orphaned-separate-copy).

## Team mode

New team runs are no longer offered when starting a chat; team work moves to workflows. A team chat started earlier still opens as before: a lead agent planned the work, handed independent parts to sub-agents, and checked their results.

Every sub-agent asks you for approvals as usual. The **Team** panel shows how many are running, how many tasks, and how many wait for you, with **Open** and **Review changes** per task. A lead must be a runtime that takes MCP. At most 4 sub-agents run at once and 20 tasks per run. Team runs cannot be scheduled.

## Hand a chat to another agent

When a chat has stopped, press **Switch to …** and then **Switch**. A new chat starts in the other runtime from this conversation: your requests, the agent's last reply of each turn, the list of changed files, and the same separate copy if there was one. The first chat stays as it is.

### When the context fills up

When a turn leaves the agent's context 70% full or more, the stopped chat shows **The context is N% full** and **Continue in a fresh chat**: the same agent starts again from this conversation in the same way, before the runtime compacts it and drops what the agent was told. A bypass mode is not carried over. The new chat also gets a checkpoint written by ERZA: the first request as the goal, what was left open or refused, the files changed with a short content hash, and the commands run with their outcome; it is told to check the checkpoint against the worktree before it continues. When a runtime that normally reports its context has not done so for a set number of turns, the chat says **ERZA cannot see how full the context is** and offers the same fresh chat early; ERZA never guesses a percentage. Only unattended runs can continue on their own (off by default); an attended chat only suggests it. A setting, off by default, also asks Claude Code to refuse its own automatic compaction through a PreCompact hook; that needs a live check, because the SDK types give the hook no output of its own beyond the generic block decision. When an agent reaches its plan's usage limit instead, the chat shows **Limited**, Auto skips that agent until the limit ends, and **Switch to …** moves the work to another one.

## Find something said in a past conversation

Type in **Find a conversation** above the list (shown once there are more than six), or press **Ctrl+K** anywhere. Besides the titles that match, you get **Messages**: each shows the passage with your words marked, who said it (**You** or **Agent**), the conversation's title, its project when it is another one, and when. Click one to open the conversation at that message, scrolled to it and briefly ringed.

- What is searched: your requests, the agent's replies and its final result. Never tool output or file contents.
- Words in any order, Arabic, English or both. Put an exact phrase in double quotes: `"rounding rule"`. Arabic spelling variants (hamza seats, taa marbuta, tashkeel) and the article ال match either way.
- Filter by **Said by** (Anyone, You, Agent) and **In** (This project, All projects).
- Order: messages that hold every word and phrase come first, then those holding some of them (marked **some of the words**). Within each group the best match leads, and a match loses half its weight for every 30 days of age, so of two equally good matches the newer comes first. At most 3 messages per conversation are shown.
- **Still indexing past conversations** appears while ERZA reads many conversations for the first time; the results so far are shown and fill in by themselves.

The index is a file in the data folder (`session-search.sqlite`), kept up to date as conversations change and read again in full when its format changes. Values that look like keys or passwords are hidden before anything is indexed. A deleted conversation leaves the index; the conversations of a removed project stay searchable, as they stay in the list. From your phone, searching works wherever the chat list does.

Agents can search too, with the ERZA tool `session_search` (see [MCP](mcp.md#erza-tools-built-in)): this project's conversations by default, all your projects when they ask for it. Nothing is shared from a project you excluded from memory, not even with its own chats, and nothing at all while memory is paused. The Activity log records how many passages a search returned, never what was searched for or found.

## Save a chat as a skill

Under a chat that has ended, press **Save as a skill**. Your chat model drafts a skill from what you asked, the agent's final reply and the names of the tools used, never tool output or files. Read the draft, edit it, then save or discard it. A saved skill goes to your own skills and is not turned on anywhere until you do that in Skills.

When the chat looked like something you will repeat, ERZA offers this in one line; **Not now** hides it for that chat. When the draft improves a skill you already have, you see both texts; improving a skill that came from a pack or plugin saves a copy of your own and leaves the original alone.

## Completion evidence

When a turn ends, open **Details**, then **Evidence**. In a software project where the chat changed code, the first line is **Check after the last change**, with one of these words:

| Word | Meaning |
|---|---|
| Yes | A check ran after the last code change and passed: "Existing checks passed (exit 0)." The command is shown, with who recorded it: "Recorded by the kit" or "Run by the chat". The exit code is shown when the kit recorded it. |
| Yes, failed | A check ran after the last change and failed. |
| No | No check ran after the last change. |
| Unknown | A check may have run, but its output was piped on or events were dropped, so whether it passed cannot be read. |

A check the kit recorded after the last edit is used first; otherwise the chat's own commands are.

Below it, ERZA checks what the chat did, from git and the chat's own record:

| Check | Pass, Warn or Block |
|---|---|
| Files attributed to the chat | Warn if none. |
| Secrets in added lines | Block if found (the values are not shown). |
| Lockfile or build configuration changed | Warn. |
| Diff larger than 800 lines | Warn. |
| Failed commands | Block if the last command failed, Warn otherwise. |
| Checked after the last change | Pass if a test, build, lint or type check ran after the last code edit and passed ("Checked after the last change: npm test"). Warn if code changed after the last check ("3 files changed after the last check") or no check ran at all. |

The last line appears only in a software project where the chat edited code; edits to documents and images (md, txt, pdf, png and the like) do not count. A check that failed is left to the failed-command line. When the kit verified the project after the last edit and its evidence is fresh, the kit's verdict stands and this line stays out. A check is recognised by its command: npm, pnpm, yarn or bun test/lint/typecheck/build/check, vitest, jest, playwright test, tsc, eslint, pytest, ruff, mypy, go, cargo, dotnet, Maven, Gradle and make test or build commands, and the kit's `workflow.ps1 verify`. Add your own in Settings. It is evidence only: it never keeps the chat going.

### Written documents, data and subjective work

For chats that write documents or data, the evidence adds lines that say what was and was not verified:

| Line | What it does |
|---|---|
| Citations | Local file citations in the documents the chat wrote must exist. Web links are counted and never opened. |
| Numbers | A figure with a unit, percent or currency sign on a line that cites a local file is looked up in that file. It reports how many were found, not found, and not checked (the source is not a text file, or could not be read; PDFs and Office files are not read here). A match means the figure appears, not that it measures the same thing. Text files are the document types and data types set in Settings. |
| Data | Data files the chat wrote (csv, tsv, json) are paired with the script command that produced them and marked **re-run to verify**. ERZA never re-runs them for you. With no script run, it says the numbers came from the agent's text and are unverified. |
| Approval | In a general project, a chat that wrote documents with nothing checkable gets **Approve this output**. The line stays Warn until you approve; if you do not within the set number of days of the chat ending, it says the output counts as not approved. **Withdraw approval** undoes it. |
| Coverage | One sentence listing what was checked automatically and what was not. Statements that are not a figure next to a file citation are never checked. |

Below that: files added and removed, each command with **Done**, **Failed** or **No result**, and the harness verification state when the project has the kit. In a folder that is not a git repository, the line counts and the secrets check compare with the restore point taken when the chat started; see [Restore points](artifacts.md#restore-points), also listed under the evidence.

## Folders that start code of their own

When the project folder holds hooks, MCP servers or skill scripts that ERZA does not know (see [What runs here](overview.md#what-runs-here)), the box shows them above the message with two actions. **Accept what runs** lets chats start as usual. **Start in study mode** starts this chat without loading any of it. Until you choose, **Send** is off and the bridge refuses the start with an error naming the entries.

A **study mode** chat is marked **Study mode** under its title. It uses no project settings, hooks, skills or MCP servers and cannot write:

| Runtime | What study mode does | What it cannot hold back |
|---|---|---|
| Claude Code | Loads only your own Claude settings, in **Plan only** mode with only the Read, Glob and Grep tools. | The project's `CLAUDE.md` is not read either. |
| Codex | **Read-only sandbox**; no MCP server is passed. | Codex decides itself whether to load the project's hooks, settings and skills, and it can still run read-only commands. |
| ACP agent | Every permission request is refused; no MCP server is passed. | What the agent does without asking, and the settings it loads. |

The header of a chat on Codex or an ACP agent repeats that limit instead of claiming more than study mode does there.

## Watch the agent browse

When the [agent browser](browser.md) is on, the chat header has a **Browser** button. It shows the browser an agent opened for this chat, live, and lets you take it over, pause it or close it. A green dot means this chat has one open; an amber dot means it waits for your answer, which you give here in the chat.

## What the chat states mean

| Word | Meaning |
|---|---|
| Starting, Running | Getting ready, or working. |
| Needs approval | Waiting for your decision. |
| Stopping | You asked it to stop; waiting for the runtime. |
| Completed | The turn finished. Not the same as an accepted task. |
| Failed | The runtime reported an error. |
| Cancelled | You stopped it. |
| Interrupted | It was running when ERZA stopped. It cannot be reattached; continue it instead. |
| Stop unconfirmed | Cancelled, but the runtime never confirmed it stopped. |

Up to 4 chats run at once.

## Plan first

With plan mode on, a request that Auto reads as plan or change work, and that names a risk word or points at many files, shows **Plan first?** under the composer. Nothing starts until you press **Plan first**; Auto only suggests it.

A planner chat (the `planner` effort profile, in the runtime's plan mode, so it changes nothing) writes a plan: a goal, steps with the files each may change and how to check it, and checks for the whole. ERZA refuses a plan that is not valid, has more steps than the limit, names a file outside the project, or touches a protected path, and shows why. Otherwise the planner's chat shows the plan in its side panel with **Approve and run** and **Reject**. On approval one chat runs each step in turn, told its step and the plan, and asking you for approvals as usual. A failed step is tried again up to a set number of times, and only when the failed try changed nothing; otherwise the run stops and the panel shows what failed, so you can plan again. **Cancel plan** (while planning or running) stops the chat that is running and marks the plan cancelled. Plans are saved, so the panel still shows them after ERZA restarts; a plan that was running when ERZA restarted shows **Interrupted** and is never resumed.

A request that mentions deleting, money, secrets, production or sending something away shows a **Risky** line under the composer whichever agent is picked, so check the mode before sending. The line is read from the request as you type, with the same short pause Auto uses.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_ATTENDED_MAX`, `ACC_EVIDENCE_APPROVAL_DAYS`, `ACC_EVIDENCE_CHECK_COMMANDS`, `ACC_EVIDENCE_DATA_EXTENSIONS`, `ACC_EVIDENCE_DOC_EXTENSIONS`, `ACC_HANDOFF_AT`, `ACC_HANDOFF_AUTO`, `ACC_HANDOFF_BLIND_TURNS`, `ACC_HANDOFF_BLOCK_COMPACT`, `ACC_PLAN_MAX_STEPS`, `ACC_PLAN_MODE`, `ACC_PLAN_STEP_RETRIES`, `ACC_PROFILES`, `ACC_UNATTENDED_MAX`, `ACC_VOICE_LANGUAGE`, `ACC_VOICE_NO_SPEECH_MS`, `ACC_VOICE_PARTIAL_MS`, `ACC_VOICE_PROMPT`, `ACC_VOICE_SILENCE_LEVEL`, `ACC_VOICE_SILENCE_MS`.
