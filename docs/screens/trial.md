# Field trial

The Field trial page is a temporary instrument for running ERZA on real projects and real work. For each part of ERZA it counts how often it was used and what came of it, per project or across all of them, and puts your own verdict on each finished chat beside the numbers. Every figure is read from what this computer recorded; nothing leaves the machine.

The page goes away when the trial ends. Turning the trial off removes the page, its routes and the mark under each chat; the marks you gave stay in `trial-marks.json` in the data folder.

## Reading the figures

- **This period** and **The period before**: the period you choose (7, 30 or 90 days, ending now) and the same length just before it.
- A rate always shows the count behind it, such as "12 of 40". Below the threshold (10 by default) it says **too few to judge** and shows no percentage.
- Two periods are compared only when both reach the threshold; otherwise the second column says **too few to compare**.
- No score is made from the numbers, and no weights are applied.
- **Not measured yet** under a section names what the records cannot tell, and why.
- When the records start after the period begins, a notice says so: the first days of that period count nothing.

## What it counts

| Section | Read from |
|---|---|
| Was it useful? | Your marks on finished chats. |
| ERZA's own reading | Chat records, evidence, kept restore points with the activity log for going back, and your marks; see below. |
| Chats | Chat records: how chats ended, time to finish, new tokens, cache re-reads and cost per chat. |
| Tools agents used | Tool calls in chat records: shell commands and file reads against ERZA's own tools (`knowledge_search`, `related_files`, `session_search`, `recall_memory`, `impact`), and in how many of the chats that had ERZA's tools the agent called one at least once. Pick 7 days to read it week by week against the week before. |
| Approvals | Approval events in chat records, and the activity log for dangerous commands run without asking. |
| Restore points | Kept restore points, and the activity log for going back. |
| Knowledge and chat search | Knowledge searches agents ran, and the activity log for past conversations searched and read. |
| Skills | The activity log for skills drafted, kept, dismissed, turned on and off; chat records for skills opened. |
| Memory | The activity log for memories proposed, accepted and rejected; recall calls in chat records. |
| Checks and the kit | Chat evidence ("changed and not checked", a failing last command), kit gates run from ERZA, kit commands agents ran, and guard blocks. |
| Retries and limits | Chats stopped at a limit, and schedule runs: retried, failed, missed. |
| Auto agent choice | Shown only when chats carry the agent Auto picked and whether you started another one. |

## Marking a chat

Under a finished chat, and in **Waiting for your mark** on this page, press **Useful**, **Partly** or **Wasted**. Press the same mark again to take it back. A short note is optional; it is saved when you press Enter or leave the field.

## ERZA's own reading

On **Your verdict**, every finished chat also gets ERZA's own reading: **Probably useful**, **Mixed** or **Probably wasted**, always with the facts it stands on in words, such as "Finished; code changed and no check ran after; you wrote again 40 seconds after a reply". No model is asked and nothing is scored or summed.

The facts, read from what this computer recorded:

| Fact | Read from |
|---|---|
| How it ended: finished, failed, cancelled, stopped at a limit, interrupted | The chat record's status. |
| Its last command failed; code changed and no check ran after | The chat's evidence, the same as "Checks and the kit" (the second in software projects only). |
| You went back to a restore point from before it | The activity log's "went back" naming a restore point still kept that was taken before the chat ended, within a set number of minutes after it. |
| You asked for the same thing again in a new conversation | A new conversation in the same project, started within a set number of minutes, whose first request shares enough of its words. Scheduled runs and very short requests are never compared. |
| You wrote again soon after a reply | Your next message in the same conversation within a set number of seconds of a reply: how soon, and how many times. |
| You denied a request | Approval events you answered with Deny. |
| Its final reply names work left, skipped or not verified | The phrases set for this, quoted with the words around them. |
| What it cost against the typical chat of its runtime | Cost, or new tokens where the runtime reports no cost, above a set multiple of the median of that runtime's chats. Noted, but it decides nothing by default. |

The reading comes from a small rule table, read in order: the first fact a chat has sets the reading. By default going back, asking again, failing or being interrupted read as probably wasted; being cancelled or stopped at a limit, a failing last command, unchecked changes, work left in the reply, writing again soon after a reply, or a denied request read as mixed; a finished chat with none of these reads as probably useful. A chat with no fact behind a reading shows none.

**Not measured yet** under the section names what the records cannot tell: whether writing again was a correction or the next step, work undone or redone outside ERZA, going back to a pruned restore point, unfinished work named in other words, and why a chat was cancelled.

### Checked against your marks

Your own mark always wins; ERZA's reading is checked against it. The section says "ERZA's reading agreed with your mark on N of M chats" (Mixed counts as agreeing with Partly), split by reading, and lists your marked chats with its reading beside your mark, those that disagree first. Below a minimum number of marked chats it says "too few of your marks to check this against" and the section is stamped **Unchecked**. When it agrees with a low share of your marks, it says plainly that it agrees poorly.

In **Waiting for your mark**, chats ERZA reads as mixed come first: a mark there tells it the most. Each waiting chat shows ERZA's reading with its reasons.

A second reading by a local chat model was tried on 24 chats with known outcomes and left out: it agreed with the known outcome no more often than the rules, about half the readings it could back with a quote were wrong, and the cases it got right (replies admitting the work was not done) are now caught by the phrase list.

The readings are part of **Save JSON** (`readings`) and **Save CSV** (one row per chat with section `reading`). They go away with the rest of the trial when the trial is off.

## Common tasks

1. Mark the chats waiting for you, mixed ones first, then read the sections and ERZA's own reading.
2. Choose one project under **Projects** to see its figures alone.
3. Press **Save CSV** or **Save JSON** to keep the raw numbers of every project and of all projects together, for the chosen period.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_TRIAL`, `ACC_TRIAL_COST_FACTOR`, `ACC_TRIAL_FOLLOW_UP_SECONDS`, `ACC_TRIAL_MIN_COUNT`, `ACC_TRIAL_READING_MIN_MARKS`, `ACC_TRIAL_READING_POOR_SHARE`, `ACC_TRIAL_READING_RULES`, `ACC_TRIAL_REDO_MINUTES`, `ACC_TRIAL_REDO_MIN_WORDS`, `ACC_TRIAL_REDO_SIMILARITY`, `ACC_TRIAL_UNDO_MINUTES`, `ACC_TRIAL_WORK_LEFT_PHRASES`.
