# Board

The board is a project's to-do list. Each card is one thing to be done, numbered with the project's letters (for example `NOVA-3`), and it moves across five columns:

| Column | What it means | What you can do |
|---|---|---|
| **To do** | Waiting for someone to start it. | **Start with …** starts a chat on it with the agent or persona chosen in Board settings (the button names it; local models say *on this computer*), the card's number and text as the request. You stay on the board; **View chat** in the notice opens it. |
| **In progress** | A chat is working on it. | **Chat** opens that chat. |
| **Review** | Its chat finished. ERZA never marks work done by itself. | **Done** when you are satisfied; **Back to to do** if not. |
| **Blocked** | Its chat failed or stopped at a limit. | **Try again** starts a new chat on it; **Chat** shows what went wrong. |
| **Done** | You marked it done. | **Back to to do** reopens it. |

The columns are headed by plain text and a count; each card is a rounded card on the page's grey, and the card's actions are pill buttons.

Each started card says what its latest chat is doing or did: *Working for 40 s*, *Waiting for your decision*, *Changed 3 files · $0.42*, or *Changed no file*. The board follows running chats by itself. A card waiting for review also appears in the [Inbox](inbox.md), and the chat's details show the card with **Mark done** and **Back to to do**.

A card remembers every chat that worked on it. Numbers are never reused: removing `NOVA-2` does not give its number to the next card.

On a general project the same cards are the open items of its Overview.

Above the cards are the box that adds one, **Start all ready** and **Board settings**. Board settings holds the rest: search and filters, the Board, List and Table views, who **Start** sends work to, the kit's tasks, **Break a goal into cards**, **Import or export**, the review count, and (with Developer tools off) the links to the other work pages. A number on the button says how many filters are on. At the review limit the count shows above the cards by itself, and a suggestion from ERZA is one line until you open it.

## Cards as a tracker

Click a card's title to open it in a panel beside the board; **Esc** closes it and puts focus back on the card. The panel holds:

- the title, description, **priority**, **labels**, **assignee** (you, a persona or an agent), a branch and linked files;
- **acceptance criteria**, each *Open*, *Met* or *Not met*, set only by you;
- **Waits for**: cards that must be done first (a circle is refused);
- **sub-tasks**, one level deep, each a card of its own;
- **activity**: your comments, and one line for each change.

The same cards show as a **Board**, a **List** or a **Table** (the choice is remembered). Search, status, priority, label, assignee and waiting narrow all three; **/** opens Board settings on the search box. Drag a card to reorder it or move it between columns; with the keyboard, **Space** lifts a card, the arrow keys choose a place, **Space** drops it and **Esc** cancels. Only **Start** puts a card in progress and only **Done** marks it done.

Keys (not while typing in a field): **J** and **K** next and previous card, **Enter** opens, **N** new card, **G** then **B**, **L** or **T** for board, list or table, **?** lists every shortcut.


## The work pages

A row of links above the board (in **Board settings** with Developer tools off) reaches six pages of the same project work. Each has its own address, so Back works between them and a link can be shared on this computer.

| Page | Address after `#/work/<project>` | What it is for |
|---|---|---|
| **Board** | (none), or `/card/<card>` for one card open | The cards, as above. A running round shows as a strip above the review meter, and **This round only** narrows the board to it. Big jobs are not cards in **To do**: they have their own page, and their cards carry a small link to it. |
| **Today** | `/today` | What waits for you (oldest first, with how long), what the agents finished, what is working, what is stuck, money and limits. **Review N cards** opens the oldest waiting card. The side card **Daily summary** sets when the same summary goes to your Inbox, whether it also goes to the linked chat, and whether a report is added when a round ends. |
| **Plan** | `/plan` | **Next round** on top (name, goal, dates, its cards, one sentence that says whether it fits, **Start this round**, or **Start anyway** over your limits), **Not planned yet** below with **Add to round**, and **What fits** with your limits and a suggestion from recent rounds. The first **Plan a round** turns rounds on for the project. |
| **Rounds** | `/rounds`, `/rounds/<round>`, `/rounds/<round>/finish` | Running, next and finished rounds. A round shows a progress chart (in the round, finished by agents, approved by you), its limits, its cards grouped by who is next, and what changed since the start. **Finish round** asks where each unfinished card goes, then shows the report and what to change next time. |
| **Big jobs** | `/jobs`, `/jobs/<job>` | Groups of cards with a bar split into approved, waiting for you, working and not started, and the money against the estimate. **Close big job** is yours alone. |
| **Reports** | `/reports` | Approved and cost round by round (week by week when rounds are off), waiting for you over time, each approved card's estimate against its cost, and where the time went. Every chart has **Show as table** with the same numbers, and every mark can be reached with the arrow keys. |

Reports leaves out what ERZA does not keep: the time you spent reviewing, past changes to the review limit, and chats that waited on a tool approval in the past.
