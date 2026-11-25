# Workflows

Steps that run one after another: a persona writes, you approve, another persona reviews, the board card moves. You build one on a canvas, without writing JSON, then publish it. A run always uses a published version, never a draft.

## This project or all

With a project open, the list can show **This project**: workflows that name that project or none. **All** shows every workflow. A search step that names a source by id stays in the project the run belongs to; to read another project, a step has to name it.

## Common tasks

### Build a workflow

1. Press **Create** and name it. It starts with a start step and an end.
2. Press **Add a step**. With a step selected, the new one joins after it.
3. Select a step to fill it in on the right. Its fields come from what that kind of step needs. A persona step takes a persona, its instructions and a name to keep the answer under.
4. Join steps by pressing a round exit on one and then a round entry on another, or by dragging between them. Without a mouse, use **Where it goes next** on the step's details. A join that cannot work is refused with the reason.
5. Fix what **Problems** lists. Selecting a problem takes you to the step and field. Warnings do not stop publishing; errors do.
6. Press **Publish**.

### Persona teams

**Start from a template**, then **Persona teams**, lists templates where several personas work together:

- **Doer and reviewer**: the doer works, the reviewer checks and leaves by **approved** or **changes**; changes go back to the doer, at most the rounds you set. When the rounds run out, an approval asks you whether the last version is accepted, so unapproved work never ends as approved.
- **Hand-over line**: each persona does its part, then hands its work to the next; each is handed only the work before it.
- **Manager and workers (one at a time)**: the first persona names, by its exit, which of the others works next, or **done**, up to a turn limit. An answer that names none ends the run.
- **Manager and workers (in parallel)**: a **Hand out work** step (`agent.dispatch`): the lead persona hands parts of the task to the member personas, several at once, each in its own git worktree in a git project; then an approval where you review and merge what you accept.
- **Decision escalation**: a worker goes on until it needs a decision; a decider persona makes it, or hands it to you as an approval when it is yours to make.

**Use** asks for the personas (with fewer than the template needs, it links to the roles on the Personas screen), a name, the rounds or turns, and the project. It makes an ordinary draft in your personal space and opens it here; every step stays editable. The list shows a **Team** badge and a **Teams** filter.

What a persona step is handed:

- **Receives** lists the state keys it gets; left empty, it gets every key that holds a value. Each value arrives marked as data, with the key and the step that wrote it, and is cut at a set length. Run inputs are marked as data too, unless you started the run by hand.
- **Asks** lists personas this step may ask for an opinion while it works (the `ask_persona` tool). An asked persona runs as itself, under its own agent and monthly budget, and only reads: writing files, running commands and sending data out are refused on top of its own limits, and it cannot ask or hand work on. A limited number of asks per step, each counted on the run budget. Asking happens only in a run you start by hand; the builder warns otherwise, and a persona on an agent that cannot keep it from writing cannot be asked.
- **Exits** let the persona pick where the run goes: it ends its answer with `EXIT: <name>`, and any other answer takes **default**, which must be connected. An exit routes the work; it never stands in for your approval.

A **Hand out work** step lists its **members**: the personas the lead may hand tasks to, and the files each may write (left empty, it writes nothing without asking you). The lead decides at run time who works next, only among them; it cannot pick another persona, a mode, a model or wider files, and each such try is refused and logged. A member works as itself, on its own agent, under its own limits and monthly budget, and also carries the lead's refusals. **Uses its own limits** lifts that for one member: the builder says in words what it lets through ("Planner cannot write files; Builder can, so Planner can have that done through Builder"), publishing then needs your approval, and each start is logged. A member's routine work (editing project files, ordinary commands) follows the same approval policy as any chat. A risky operation always asks you under the member's name, and no rule, earlier approval or allow list in the agent's own settings answers for it: a command ERZA's danger rules flag, a protected file such as `.env`, and anything that sends data out. An excepted member also asks before anything the lead itself may not do. A member therefore runs only on an agent ERZA can make ask (Claude Code today); another is refused with the reason. Each task sets aside a share of the run budget while it works; one that does not fit is refused to the lead. A limited number of tasks at once, and in a step. It runs only in a run you start by hand.

Limits for a workflow with a persona step: a loop repeats at most a set number of times, or it cannot be published. A run spends at most a set amount, lower when the workflow's own budget is lower; a persona step whose chat reports no cost counts as a set amount per step. Once the budget is spent, the next persona step does not start and the run says why, and each chat gets no more than the run has left.

### Use what an earlier step produced

**Values from earlier steps** lists what the steps before this one keep. A branch condition or a data step offers them in a list; the exact expression sits under **Advanced**.

### Project loops

A workflow linked to a project can read the whole project, work through it item by item and report. **Start from a template**, then **Project review loop**: choose the project and three personas (one reviews each spec, one plans the tasks, one checks the result). It makes two drafts. **Review one spec** is the item workflow; the loop reads the spec files, runs **Review one spec** once for every file, turns the findings into cards in Backlog, has the checker read the result and leaves you a note in the Inbox. Publish **Review one spec** first, then the loop.

- **Project steps.** The **Project** group holds **List project files** (paths, sizes and times, never contents; files git ignores, secrets and links are left out), **Read kit tasks**, **Read board cards**, **Make board cards** and **Board card**. They run only in a project. A card made by a workflow lands in Backlog or To do, never In progress or Done, and the same key never makes a second card, also after you removed the first. A card moved by a workflow can go to To do, Blocked or In review, never Done: Done stays yours.
- **Items.** A **Map in parallel** step can name what each item is called (**Label**) and keeps one row per item. A failed item does not stop the others. An item ends Done, Failed, Cancelled, Blocked or Skipped. Skipped means the loop's spend limit was reached before it started.
- **Run workflow.** The project's overview lists its published loops. **Run workflow** starts one; the table shows each item with its state and cost, and **Cancel** stops that item only. In the builder, the run's **Trace** tab shows the same table.
- **From the project chat.** A loop made from the template can start from the project chat. It appears under **Options**, **Send to a workflow**, marked **Start**. Your message starts a run and the answer links to it. It works only from the ERZA page on this computer.
- **One run at a time.** The template makes the loop refuse a second start in the same project while one run is open.
- **Asking you.** A run you started by hand can ask you, in the Inbox, under the item's label; your answer continues only that item. A run nobody started by hand cannot ask: its requests are refused, unless the project lets them wait (below).
- **Spend.** One limit covers the loop and every item below it. When it is spent, the items that have not started are skipped and the run says so.
- **Cards as items.** **Pick ready cards** gives the cards that may start now, by the same rules as the board's Start: no open blocker, no overlap with files a card in progress declares, the review and spend limits, free session slots and free copies. A card with no declared files runs alone unless the step says otherwise. When a **Map in parallel** step names each item's **Card**, the card's sessions are linked to it, and at the run's end the card moves: finished to In review, failed to Blocked with the reason, cancelled to To do. A card you took over by hand, whose last chat is yours, is left where it is. A card can have only one workflow run going.
- **Start with a workflow.** On a project with a linked workflow, an open card in Backlog, To do or Blocked shows **Start with** and the workflow's name. It starts that workflow on the card, through the same checks as the board's Start.
- **Writing side by side.** An item that runs beside others and may write gets its own copy of the project on its own branch. **Writes** on the map step limits each item to the files its task declares; a persona on an agent that edits without asking ERZA cannot hold such a limit, so that step is refused. A persona that may write in an item with no copy of its own is refused.
- **Merging.** **Merge item branch** checks, merges or undoes one item's branch into the run's branch, one at a time per project. It never touches your checkout or branch, never forces, resets or pushes, and refuses any branch that is not an item of this run. Setting it to merge makes publish ask for your approval.
- **Starting by itself.** A schedule can start on **You add or move a card**: only a card you add or move into a column starts it, never one the app, ERZA or an agent moved. A **File change** trigger with batch on takes a whole burst of changes in one run after a quiet time, and changes made while its own run is going never start it again. Both need **Let workflows start by themselves here** in the project's settings, under Triggers; without it the folder is not watched and the schedule is skipped.
- **Waiting for your approval.** With **Requests may wait for me** on in the project's settings (on this computer, with a confirm), a request from a run nobody started by hand waits in the Inbox and Telegram instead of being refused. Nothing is allowed without you. Each card shows when it expires: the workflow's approval wait (`approvalWaitMinutes`), at most a set time. When the wait passes, the request is refused and the item ends Blocked. A waiting item keeps its place, so no new item starts in it.

### The AI agent step: whole documents, typed answers, unsure

- **Knowledge.** Once a source is chosen the agent gets two tools: search, and **Read a whole document**. Reading opens one document from the chosen sources only (never any other file), in parts of a set size; a cut part ends with a `[truncated at N chars]` note and the next part is read from where it stopped. Untick it on the Knowledge tab to leave only search.
- **Answer.** On the Prompt tab, **Text** keeps whatever the agent writes (existing steps stay this way, and a new step starts as Text too, because fields need you to decide what to ask for). **Fields** asks the model for JSON, checks it against the fields you define, asks once more when it does not match, and fails the step with the reason if it still does not. Start from Verdict, Yes or no, Score or Facts, or add your own fields. Later steps pick each field (for example `state.verdict.decision`) in the value list.
- **Unsure.** Tick **Let the agent say when it is not sure**. The agent can flag an answer it does not trust; the step then has an **unsure** exit, shown on the canvas beside **next**, where you can send the run to an approval or another step. If nothing is connected to it, the run goes on through **next** and the step shows **Unsure** with the reason. The reason is also kept under the name you give it, empty when the agent was sure.

### Chatbots: Reply and Reply and wait

A workflow that starts from a **Chat message** (or a signed webhook) can talk to the person. **Reply** sends a message and goes straight on. **Reply and wait** sends a message and pauses until the person's next message arrives, then keeps it in a state key and goes on; put it in a **Repeat** loop for a chatbot. Both keep the whole conversation in one state key (**Keep the conversation as**, `chat` by default), and a test run shows it as a transcript with the sources an answer cited.

- **Timeout.** **Stop waiting after** sets how long Reply and wait waits; left empty it uses the default (a day). When it passes the run leaves by the **timeout** exit; with nothing connected there the run ends. A paused chat survives a restart of ERZA.
- **Ask ERZA.** On Home, choose the workflow under **Send to a workflow**. Its reply appears with its sources; while it waits, your next message goes to the same conversation. **Start over** begins a new one.
- **Webhook chats.** A workflow that starts from a webhook names a **Secret that signs their messages** on Reply and wait. The caller reads the first reply with a signed GET to `/hooks/workflows/runs/<run id>/conversation` and sends each message with a signed POST of `{"message": "..."}` to `/hooks/workflows/runs/<run id>/message` (the run id is the conversation id the webhook start returned). Signing is the same as for webhooks. The answer holds `replies`, `citations` and `awaiting`.
- **Hand to staff.** **Hand to staff** passes the conversation to a person of the client's staff and keeps the bot silent until it ends. Wire the **human** exit of Reply and wait to it: a Telegram visitor who sends `/human` takes that exit. It leaves by **back** when staff end it, **timeout** when nobody takes it in time (**Wait for a person to take it**), and **unavailable** at once when nobody can be asked. In a test run the panel shows **Handed to staff** with **Staff ends** and **Nobody answers**, which take back and timeout.
- **Telegram.** When you export a chatbot, tick **Also answer on the client's own Telegram bot**. The client creates the bot and puts its token in their server's environment; it is never typed in ERZA. The README of the export lists the steps, including pairing the staff group for Hand to staff. Telegram can read every bot message.
- A reply step in a workflow that starts from anything else is refused when you save, with the reason.

### Answer from knowledge (RAG)

**Answer from knowledge** (under **AI**) answers a question from your own documents. Choose the **Question**, the model, and where to **Look in** (the same project and document pickers as the agent's Knowledge tab). It finds the best passages, has the model answer only from them, and keeps `{ answer, found, citations }` in a state key: each citation names the file, the project and a quote. When nothing relevant turns up, or the model says the passages do not hold the answer, found is false and the answer says so; the step never invents one. **Passages to read** and **Lowest match score** default to the workflow settings. **Answer** can be **Fields** as on the agent step. The **Chatbot over your documents** template wires it to Reply and wait.

### Branch

A **Choose a branch** step has one exit per branch plus **default**. Select the connection of a branch to say when it is taken.

### Use a service you connected

Connect Gmail, Slack, GitHub and the like on **Apps**. Their actions then sit in the steps panel under the service's name (**Service action**), and their events start a workflow (**Service event**). In the step, pick the **Action**, the **Account** to act as (or **Connect** one from there), and fill **What to send**: one field per input of the action, required ones marked with *, each either typed or taken **From state**. An action that sends, deletes or shares waits for your approval in the Inbox each time. A workflow with a service step cannot be exported.

### Ask for a go-ahead

An **Approve** step stops the run until you answer. The run shows one card with the question, what approving does and what rejecting does; the same card appears in the Inbox and on Home, and your phone can answer it through Telegram (see [Approve from Telegram](settings.md#approve-from-telegram)). Approving takes the **Approved** exit, rejecting the **Rejected** exit. A step that acts outside ERZA asks the same way and is marked on the card.

### Test it

Press **Test**, then **Run the test**. Each step shows its status, how long it took, what it cost and, if it failed, why. Select a step to see its input and output. **Reopen a past run** shows an earlier run on the canvas. A test runs the published version.

### Two people, one draft

The draft saves as you work. If someone else saved first, you see both versions side by side and nothing is overwritten until you choose.

### Look only

If you may not change a workflow, it opens read only and says who owns it.

## Keyboard

Tab moves between steps and connections. Enter selects. Delete removes the selected step or connection. Alt with the arrow keys moves a step. Escape cancels a connection you started.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_AGENT_TOOL_TEXT_CHARS`, `ACC_TEAM_MAX_PARALLEL`, `ACC_TEAM_MAX_TASKS`, `ACC_UNATTENDED_MAX_BUDGET_USD`, `ACC_WORKFLOW_APPROVAL_WAIT_MAX_MS`, `ACC_WORKFLOW_ASKS_PER_STEP`, `ACC_WORKFLOW_CHAT_REPLY_TIMEOUT_MS`, `ACC_WORKFLOW_LOOP_RUN_USD`, `ACC_WORKFLOW_RAG_MIN_SCORE`, `ACC_WORKFLOW_RAG_TOP_K`, `ACC_WORKFLOW_TEAM_ROUNDS_MAX`, `ACC_WORKFLOW_TEAM_RUN_USD`, `ACC_WORKFLOW_TEAM_STEP_USD`.
