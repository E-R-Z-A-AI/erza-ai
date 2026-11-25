# Memory

Who you are, what was decided and what you prefer. Every chat is told this before your request, in Claude and in Codex alike.

![The Memory screen](../assets/memory.webp)

## What you see

- **To remember**: things ERZA found in your finished chats. None of it reaches a chat until you remember it.
- **Remembered**, with a one-line **Remember that…** box on top to add an entry, then your entries grouped as Decisions, Lessons, Preferences and Facts, with search and filters.
- **About you**: your profile, with a character count and a hint of what an agent knows: **Who you are**, **How you communicate**, **Rules an agent must keep**.
- **What chats are told**: how much of your profile and memories fits, with **Pause memory**, **Off for this project** and **Export**.
- **Project kit**: the project's name, then the decisions and lessons the project's kit keeps (read-only).

## Common tasks

### Write your profile

Type in **About you** and press **Save profile**. Or press **Write it with an interview**: it opens a new conversation in [Personal](personal.md), never in a project, that asks you questions and drafts the profile. The draft is written only after you approve it.

### Remember something

1. Type it in **Remember that…**. The rest of the form appears as you type.
2. Pick a kind: **Decision**, **Lesson**, **Preference** or **Fact**. For a decision, add **Why**, and optionally **Not chosen**.
3. Choose **Every project** or one project.
4. Press **Remember**.

### Review proposals

For each proposal: **Remember**, **Edit first** then **Remember**, or **Not this**. **Remember all** takes every one that replaces nothing.

When a proposal looks like an update of a current memory (same kind and project, at least 50% of its words in common by default), the card shows "Replaces: the old text". **Replace it** marks the old memory replaced (it stays in History); **Keep both** remembers the new one beside it; **Not this** drops it. Nothing is ever replaced without your choice.

What you reject is not proposed again, from a chat or an import, even with different case, spacing or punctuation, or a leading "remember that". If the same thing comes up again in two more chats, it is proposed once more, marked "You rejected this before; it came up again in 2 more chats". A quiet line under the proposals says how many are held back; **Clear** lets them all be proposed again (with **Undo** for a few seconds). ERZA keeps only a fingerprint of each rejected sentence, not the words, for at most a year. The same holds for **Not now** on a "save it as a skill?" suggestion: a later chat with the same request is not asked again until it has come up twice more.

ERZA proposes from your own words and the agent's final reply, never from tool output. Up to five per chat. Anything that looks like a password, key or card number is dropped. No proposals are made for scheduled runs, team sub-agents, cancelled or interrupted turns, or while memory is paused or off for the project. A turn that went wrong (it failed, stopped at a limit, or ended on a failed command) is read too, since that is where lessons come from; its proposals are marked "From a turn that failed", or how else it ended.

If your chat model is in the cloud, it reads finished turns only when you tick **Let the chat model at** (its host) **read each finished turn**. That is off by default; without it ERZA uses its own rules on your computer.

### Bring your history from ChatGPT or Claude

On **Import from ChatGPT or Claude**, press **Choose export file** and pick the `.zip` you were emailed, or the `conversations.json` inside it. ERZA shows how many conversations it found and who will read them: your local chat model, ERZA's own rules, or a cloud chat model if you allowed that above. Press **Start reading**; you can leave the screen and come back, or press **Cancel**.

Only what you wrote is read, never the assistant's replies. What it finds lands in the proposals above, marked with the conversation it came from, and nothing is remembered until you accept it. The file is not kept. An import adds at most 50 proposals and reads the newest 500 conversations; when the proposal list is full, review what is waiting first.

To get the export: in ChatGPT, **Settings**, **Data controls**, **Export data**; in Claude, **Settings**, **Privacy**, **Export data**.

### Edit or forget an entry

Use the pencil to edit, or the bin to forget. Forgetting deletes the file at once.

### Save a decision into the project's kit

On **Kit of** (the project), press **Save to kit**, fill in **The ruling**, **Why** and **What would change this**, then **Write the decision file**. It writes a new file in the repository's `.agents/decisions/`; nothing existing is overwritten.

## What the states mean

| Word | Meaning |
|---|---|
| In use, Paused, Off here | Memory is told to chats; paused everywhere; off for this project. |
| Told | Fits the budget, so new chats here are told it. |
| Past the budget | Older entries that do not fit; told again once newer ones go. |
| Never told | Its project was removed. Move it to keep using it. |
| Found by rule | Your own words carried a cue such as "remember" or "from now on". |
| Suggested · N% | The chat model picked it, with its confidence. |

## Source, validity and history

Each entry records where it came from (you, a chat, a file or a model), a trust tier (your words, from evidence, or model-written), when it became true and when ERZA learned it. Entries are never rewritten: editing the text, kind or reason saves a new entry that replaces the old one, which moves to **History** with the date it stopped being true. Accepting a proposal that names an older entry to replace does the same; nothing is replaced without you. Chats are told only current entries.

Text that looks like an instruction to an agent, or hides characters, is held as it arrives (your own words are only held for hidden characters) and shown in History with the reason; if the check itself fails, the text is held too. Delete a held entry or write it again in other words.

## Limits and where it is stored

Your profile can be up to 6,000 characters; chats are told up to 4,000 characters of memories, all of them while they fit. Past that, the entries that share most words with your request are told (forms of one word count, such as "migrate" and "migrations", and a word most entries share does not), newer ones first among equals; one entry holds up to 1,000 characters; at most 500 entries. Everything is plain files in the data folder, under `memory`: `identity.md` and one file per entry in `entries/`. Each entry's header also carries `source`, `trust`, `status`, `valid_from`, `valid_until`, `recorded`, `supersedes` and typed `links`; files without them load as your own current entries. You can read, edit and back them up yourself.

Whichever runtime runs a chat receives your profile and the memories that fit, unless memory is paused or off for that project. The same rule covers past conversations: an agent's `session_search` finds nothing while memory is paused, and nothing from a project where it is off, whichever project asks. Your own search on [Chats](sessions.md#find-something-said-in-a-past-conversation) still finds them.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_MEMORY_SUPERSEDE_OVERLAP`.
