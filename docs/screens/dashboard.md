# Dashboard

The Dashboard shows how the agents' work went over a period: what it cost, how chats ended, what agents asked you and how long they waited, which schedules ran, and where the work goes. Every figure is counted from what ERZA recorded on this computer. The page only reads: nothing is started and nothing goes over the network.

![The Dashboard over seven days: usage, cost and how chats ended](../assets/dashboard.webp)

## Choosing what to see

- **All projects** or the selected project alone, at the top right. The choice is kept in this browser.
- **Today**, **7 days**, **30 days** or **90 days**. Today is counted per hour, 7 and 30 days per day, 90 days per week.
- The figures refresh while the page is open. Press **Refresh** to read them at once.

## The sections

The strip of what waits for you and the setup line stay on top. Below them the page is in tabs, and it opens on the one you last used: **Overview** gives one figure for each of the others and opens it; the rest are Usage and cost, Kit numbers, Results, Approvals, Schedules, Projects and agents, and Knowledge.

| Section | What it answers |
|---|---|
| Now | How many items wait in the Inbox, how many requests wait for your answer (and since when), how many chats run now. |
| Your agent setup | The setup layers that are not in place yet, each with a button to the screen that fixes it. |
| Usage and cost | Tokens and cost per day, as each runtime reported them. A runtime that reports no cost is named, and its work is not drawn as zero. |
| Kit numbers | What each project's Agent Harness Kit recorded, beside what the chats there cost. See below. |
| Is the work landing? | How chats ended (completed, failed, stopped at a limit, cancelled, interrupted), the typical turn time, and how often the evidence warned: a command failed, or code changed and nothing checked it. |
| Approvals | Who decided each request (you, the project's policy, a command rule, nobody there to ask, no answer in time), how long you took to answer, and the commands asked most. |
| Scheduled runs | Each schedule's latest runs, oldest first, and when it runs next. |
| Where the work goes | Projects and agents ranked by chats, with their turn time, tokens and cost. Open a project to see the dashboard for it alone. |
| What ERZA knows | Whether each project's search index is current, what memory holds, and which skills agents opened. |

## Kit numbers

The **Kit numbers** tab shows one block per project. It lists every project whatever you chose at the top right, and it appears once a chat has run. A project with no kit numbers and no costed chat is left out.

For a project whose kit is 2.0 or newer, counted over the last 7 days by default from the kit's own record on this computer:

- **Gate blocks**, and **Blocks followed by a passing check**: how often the completion gate stopped a chat, and how often a check then passed.
- **Checks run (passed / failed)** and **Task accept (passed / failed)**.
- **Drift findings**, and **Proposals (made / accepted / rejected)** with **Proposals waiting**.
- **Commits the commit check refused**.
- Git counts for the same period: commits, those with a Check: line, those saying work was not run, fix-like commits and docs-only commits. Once a baseline is recorded, each shows what it was before the kit. Without one, the page says to run `workflow metrics baseline` once.
- **Agent chats**: the cost of each chat from ccusage, for Claude Code and Codex, with the latest eight listed.

A project whose kit is older than 2.0 shows one quiet line and its cost only. Updating the kit adds the numbers. A cost that cannot be read says **No cost this time**. Press **Read again** to ask the kits and ccusage at once; otherwise an answer is reused for ten minutes.

**Write it now** writes a weekly report for that project with the chat model, from git and the kit's numbers. It is facts only. **Read the one of** a date opens the latest. ERZA keeps it for you and never puts it into an agent's context. A [schedule](schedules.md) can write it every week.

## Tokens

A runtime counts the input it re-read from its cache inside its input. That re-read is cheap and repeats on every turn, so a long chat can re-read millions of tokens. The figure counts **new input and output**; the tokens **re-read from cache** are given apart, in the figure, the table, the chat lists and each project and agent row. A turn in a conversation says the same, for example "468,176 tokens (412,210 new in, 55,966 out) · 12,122,724 re-read from cache".

## Reading a chart

- **Show as table** shows the same numbers as a table, one row per period.
- Click a bar, or press Enter on it, to list the chats behind it. Each opens in its project's Chats screen.
- A state is never shown by colour alone: each kind of bar has its own mark in the key, and the table names it.
- Days before the first recorded chat say **no record** instead of zero.

## Common tasks

1. Prepare a brief: press **Prepare a brief**. ERZA writes a prompt from these figures into a chat box; you read it, change it if you like, and send it yourself.
2. Find why a day went badly: click its bar under **Is the work landing?** and open a chat from the list.
3. Turn an often-asked command into a rule: under **Approvals**, **Asked of you most** shows the commands; set the rule in a project's new chat options.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_KIT_NUMBERS_CACHE_MS`, `ACC_KIT_NUMBERS_DAYS`.
