# Inbox

The Inbox answers one question: what is waiting for you? It gathers, newest first, everything across your projects that needs your decision, so you do not have to visit six screens to find it. It stores nothing of its own: each line is read from the screen that owns it, at the moment you look.

## What can wait for you

| Line | What it means | The button |
|---|---|---|
| **Your decision** | A running chat asks your yes or no before it goes on. The line shows the tool and what it would do. | **Allow** or **Deny** right here when the request only reads, changes files or uses the network; the answer goes through the same route as the chat's own buttons. A command, an outside tool, or anything ERZA flagged dangerous says "Open the chat to decide", and **Open chat** takes you there. A flag that is one of the soft kinds also offers **Allow this kind for the rest of this chat**, nothing broader. |
| **Your decision** (workflow) | A workflow step waits for your go-ahead: an **Approve** step, or a step that acts outside ERZA such as sending a message. | See [Workflow approvals](#workflow-approvals) below. |
| **Stopped** | A chat failed or was cut off in the last 7 days. | **Look** opens it. |
| **To remember** | ERZA picked up something from a chat or an imported history that it could remember for you. | **Remember** keeps it; **Not this** drops it. Both right here. |
| **Skill draft** | A skill written from a chat, or made by combining two skills, waits for you to read it. | **Review** opens the draft under the line, to save or discard. |
| **Going wrong** | Recent chats that opened a skill went wrong at least 2 times by default: they failed, stopped at a limit, or ended on a failed command. | **Draft an improvement** writes one from those chats; it comes back as a **Skill draft** to review. Nothing changes until you save it. |
| **Schedule** | A scheduled run left a result, failed, or the schedule switched itself off after failing again and again. | **Read it** opens the result; **Open schedule** opens the schedule. |
| **Problem**, **Update** | In a project with the kit: its safety checks are off for a runtime, its last build-and-test check failed, the kit found problems with its setup, or a newer kit is ready (an **Update**; the rest are **Problems**). Also a connection whose actions changed since you approved it. | **Open Kit**, **See them** or **Review** goes to the place that fixes it. |
| **Kit proposal** | In a project with the kit: an agent proposed a note, or the kit's drift check found docs that may no longer match the code. When ERZA could draft the fix, the line reads "A change to *doc*, drafted from a drift finding". | A drafted change: **Review** opens it under the line; **Reject** drops it. Any other proposal: **Accept** or **Reject**, and **Open the kit**. |
| **Behaviour change** | ERZA proposed new text for a skill or an agent's instructions after chats that went wrong. | **Review** opens the full text before and after, side by side on a wide screen and stacked on a phone, with changed lines marked. **Approve** applies it; **Reject** drops it. If the target changed since the proposal, ERZA refuses and tells you; reject it and a new one can follow. |
| **Changes** | A chat worked in a separate copy of your project, and its changes wait for you to bring them in, keep them aside or throw them away. | **Review changes** opens the chat with its changes beside it. |
| **Card to review** | A Board card's chat finished; it says how many files the chat changed and what it cost. Only you mark a card done. | **Mark done** settles it here; **Review** opens the chat with the card and its changes beside it. |

Each line shows the project it belongs to and how long it has been waiting. **Dismiss** hides a line until the thing itself changes: a chat that fails again, or a new failed check, comes back. Questions from chats and separate copies cannot be dismissed; they are answered, or settled where they live.

Above the list, one pill per kind with its count filters the list to that kind; **All** shows everything again. The lines sit in a divider list on the page itself, each with a state chip, not in boxed cards.

Every change made from the Inbox waits a few seconds with **Undo** before it is carried out.

When nothing is waiting, the Inbox says "Nothing needs you right now."

## Workflow approvals

A workflow that waits for you shows one card, the same on Home, in the Inbox and in the workflow's test run:

- the workflow and the step, and the question the step asks;
- why it waits, and the deadline if the step has one;
- the data the step is about (what the step before it produced);
- **If you approve** and **If you reject**, in plain words. A step that acts outside ERZA (it sends, deletes, shares or runs a tool) is marked **Acts outside ERZA** and says exactly what approving will do;
- a **Note (optional)**, kept with the answer, then **Approve** or **Reject**.

After you answer, the card says what happened and stays a few seconds before the list drops it. A second answer is refused: the first one wins, whether it came from ERZA or from Telegram.

You can also answer from Telegram, with buttons in the chat. See [Approve from Telegram](settings.md#approve-from-telegram).

## Kit proposals and drafted doc changes

A drift check compares the docs with the code and lists what no longer matches. When a chat model is set up, ERZA drafts a whole-file change for each doc a finding names. **Review** shows the findings and the change as added and removed lines, which model drafted it, and a short line with how many drafts each rung has offered. A small local model is asked for search-and-replace edits on the section a finding names; if its drafts keep being refused, the draft goes to a paid model, but only after you press **Allow paid drafts** once for doc drafts (and within a daily cap you set).

- **Apply to** the doc writes the draft, only if the doc is exactly as it was when the draft was made. If it changed since, the draft is **stale** and nothing is written. The write is atomic, the doc keeps its line endings, and the approver is recorded: the git `user.name` of that project, else your system user name.
- **Reject** drops the draft and writes nothing.

A draft is not offered when it adds a line naming a path that does not exist in the project, removes lines more than two lines from every line the findings name, rewrites most of the doc (more than 30% by default), or was cut off at the model's token limit. The reason is in the schedule's run result, and the drift report stays here as a plain **Kit proposal**: edit the docs it names, then **Accept** it. Accepting only marks the proposal accepted; nothing is changed for you. A small local model often fails these checks, so many findings arrive as a plain report.

When every draft from a report is decided, the report closes with them.

## Keyboard

Every line can be reached with Tab. On a focused line, **Enter** opens it where it lives and **A** does its main action. Ctrl+K finds waiting lines by their words.

## Elsewhere

- The **Inbox** item in the menu, and the **Inbox** tab on a phone, show how many things are waiting.
- **Needs you** on [Home](home.md) shows the newest few.
- From a phone signed in through Tailscale, the Inbox can be read; each button keeps the rule its own screen has for remote use. See [How ERZA keeps you safe](../security.md).
- `npm run erza -- inbox` prints the same list; see [Command line](../cli.md).
- A note on your phone or in a chat when something new arrives, with no ERZA page open: set the notification address in `.env` to an [ntfy](https://ntfy.sh) topic, or to a Slack or Discord webhook with the format set to json, and restart. ERZA checks every 30 seconds and sends one note per check, such as "2 new in ERZA's Inbox: 1 decision, 1 memory to keep". The note carries counts only, never what an item says. What already waited when ERZA started is not sent.

If a part of ERZA cannot be read at the moment, the Inbox says which and still shows the rest.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_INBOX_ANSWER_TIERS`, `ACC_KIT_DRAFT_MAX_REWRITE_SHARE`, `ACC_NOTIFY_CHECK_MS`, `ACC_NOTIFY_FORMAT`, `ACC_NOTIFY_URL`, `ACC_SKILL_REPAIR_AFTER`.
