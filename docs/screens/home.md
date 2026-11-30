# Home

Home is a conversation. ERZA stands beside it; what needs you arrives as small cards, and you answer by clicking or by key.

![The ERZA screen: a greeting, decision cards and the message box beside the ERZA portrait](../assets/home.webp)

## What you see

- **ERZA**, at the left on a wide screen, with her name, a light for her state (**Idle**, **Listening**, **Thinking**, **Speaking**) and a short line beside her. Typing in the box makes her listen; sending makes her think; reading an answer aloud makes her speak. After a few quiet seconds she may say that she is there. On a phone she is a small round portrait with her state and last line at the top. With reduced motion the lights still change and nothing moves.
- **One question**, until you have a first chat: "What can I do for you?", the box under it, and three examples: **Summarize a folder**, **Plan my week** and **Fix something in my code**. Only the first and the last ask which folder to work in. Anything that waits for your decision shows under the box. The words are in the language you chose in setup.
- **One greeting**, after that: whether anything runs and how many things need you ("Hi. Nothing is running, and 12 things need you."), in plain counts.
- **The brief**: up to five quiet facts, such as how many recent chats finished or stopped, today's spend, how many schedules are on or paused, which projects are behind the newer kit, and whether remote access is on. A fact with no data is left out. Press one to read a sentence and a link to its screen; press it again to close it.
- **Decision cards** from the [Inbox](inbox.md): a project tag, a title and one main button with its key **A**. Hover or focus a card to read what each choice does and to see the others (**B** to **E**) and **Later** (**L**). **Later** only moves the card to the end of this list for this visit; it stays in the Inbox. A card you settle becomes a short bubble in your name, with an **Undo** for a few seconds. Three cards show; **Show N more** reveals the rest. Identical lines and several memories fold into one card, with **One by one** to split them. A decision the Inbox does not answer in place (a risky approval) says "Open the chat to decide." and opens it. **N of M decided** counts what you settled this visit. With nothing left it says "All caught up."
- **No agent is ready**, only when neither an agent nor a Chat model can take a request. One agent that is not installed is never a warning while another one works. The box stays usable either way.
- **Three chips** under the cards, made from what is true now (a paused schedule, connections not tested yet, **Pick up the last chat**) or from questions ERZA answers well. A chip fills the box and never sends; you press the arrow.
- **The box**: type, press Enter (or Ctrl+Enter) to send, Shift+Enter for a new line. Under it: **Read answers aloud**, the dictation language (**EN · ع**, automatic), the microphone, **Talk hands-free**, and the send arrow.

Chats, projects, usage and the skill library are reachable from the rail and the brief's links; **Notify me** is at the end of the page.

## Common tasks

### Settle a decision

Focus a card (Tab, or hover) and press **A** for the main choice, **B** to **E** for the others, **L** for later, or press the buttons. The keys work only while the card itself has focus, never while you type in the box. A choice is held back for a few seconds so **Undo** can bring the card back.

### Start a chat

Ask ERZA to start one (see below), or use the [Chats](sessions.md) screen of the project; with no chat yet, press an example on Home.

### Ask ERZA

Type a question or an instruction in **Ask ERZA anything** and press Enter or the send arrow. ERZA decides what you mean:

- a short **answer**, from your memory, and, when you name a project, its description, goals, open items and card and up to four passages from its documents; Home's chat is general and does not take the project open in the rail (it says which sources it used, or "No saved source used.");
- a proposal to **start a chat**, **open a skill**, **open a schedule**, **open a project** or **open a screen**.

A proposal shows how sure ERZA is and expires after 10 minutes; **Reject** drops it. A proposal to start a chat that you leave unanswered for 2 minutes starts by itself in the agent's default mode, so risky steps still ask you (a setting; 0 turns this off). A request that mentions deleting, money, secrets, production or sending something away is flagged and always waits for **Confirm**; other proposals (opening a screen) also wait. When ERZA is unsure, it asks you back instead. It answers in Arabic when you write in Arabic.

**Voice.** In the box, **Read answers aloud** reads each answer, and **Talk hands-free** starts a conversation: ERZA listens, answers, reads the answer, and listens again. Say "stop", press Esc or the button to end it; it also ends after two silent rounds in a row. Speaking over ERZA does not interrupt it unless you turn on **Speaking over ERZA stops it**, which is off because without headphones the microphone hears ERZA itself. Answers are read with a local Piper voice when you set one, otherwise with your browser's voice (a Piper voice runs on this computer; whether the browser's voice does depends on the browser). A confirmation by voice goes only through the assistant's own safe rules.

Ask ERZA needs a **Chat** model (the "Quick assistant" card on [Models](models.md)). Without one, and with an agent ready, your question goes to a new chat of that agent, where you check it and press Send; nothing starts by itself. With neither it says "The quick assistant needs a Chat model." Requests are limited to 2,000 characters; longer work belongs in a chat. Activity records only a fingerprint of what you typed, never the text.

### Get notified

Press **Notify me** to get a browser notification when a chat needs you or a scheduled run ends, while the ERZA tab is in the background. **Stop notifying me** turns it off.

### Add your first project

You do not need one to ask ERZA something or start a chat. Press **Add your first project** in the side rail, or an example that needs a folder. See [Projects](projects.md).

## What the states mean

| Word | Meaning |
|---|---|
| Starting, Running | A chat is starting or working. |
| Needs approval | A chat waits for your decision. |
| Stopping | You asked it to stop; ERZA waits for the runtime to confirm. |
| Completed, Failed, Cancelled | How a chat ended. |
| Interrupted | It was running when ERZA stopped; it cannot be reattached. |
| Stop unconfirmed | Cancelled, but the runtime never confirmed it stopped. |
| Error, Warning, Note | How serious a project's own problem among the cards is. |
| Recorded output, Observed during a chat, Recently modified, Unknown origin | Where a recent file came from. See [Files](artifacts.md). |

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_AUTO_CONFIRM_WAIT_MS`, `ACC_UNDO_MS`, `ACC_VOICE_BARGE_IN`, `ACC_VOICE_IDLE_ROUNDS`, `ACC_VOICE_STOP_PHRASES`, `ACC_VOICE_TTS_BIN`, `ACC_VOICE_TTS_VOICE_AR`, `ACC_VOICE_TTS_VOICE_EN`.
