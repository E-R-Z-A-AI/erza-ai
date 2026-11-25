# Artifacts

What agents wrote and changed in this project, newest first, and the place to read it, see what changed and comment on it. Files are read where they are; nothing is copied or indexed elsewhere. Three tabs: **Lately**, **All files** and **Restore points**.

## Common tasks

1. See what the agents did: **Lately** lists chats, newest first, each with its turns. Each turn shows the request that made it and its files: **New**, **Changed**, **Deleted**, **Same** or **Seen**, always as a word with an icon, compared with the restore point taken before that turn.
2. Open a file: click it. It opens beside the list (full screen on a phone) as **Rendered**, **Source** and **What changed**. A file a turn changed opens at What changed; a deleted one shows what it held, and can be put back.
3. Comment on a passage: select text in Rendered or Source, then press **C** or the **Comment** button by the selection, and write what should change. Comments are kept by ERZA, never in the project.
4. Send your comments: **Send comments to the agent** shows the whole message first. **Put it in the conversation** places it in the message box of the chat that wrote the file (or a new chat in this project when that chat cannot continue). You read it there and send it yourself; nothing reaches an agent from this screen.
5. Check what became of each comment after the agent's next turn: **Changed since sent**, **Removed since sent** (the text around it closed up, so the passage was deleted), **Unchanged since sent**, or **Passage not found** (neither the passage nor the text around it is there now; the comment is kept).
6. Review a whole chat: **Review** on a chat opens its first file with open comments, or its first changed file. **[** and **]** step to the previous and next changed file (in What changed, between the changes of one file), **Esc** closes the file.
7. Find any file: **All files** has search, **Origin** and **Type** filters, **Group by** and **Sort**. **Show in folder**, **Copy path**, **Copy text** and **Ask about this** work on any open file.
8. Press **Refresh** after changes on disk.

Files nobody's turn changed are listed apart under **Your own files**.

## Reading a file

| Kind | Shown as |
|---|---|
| Markdown | Rendered text; Source is the file itself. |
| CSV, TSV | A table (the first 500 rows; the rest are in Source). |
| JSON | A tree. |
| Images, including SVG | The picture, loaded through a short-lived address. |
| PDF | The browser's own viewer in a sandboxed frame (it rendered in Chrome here; a browser without a built-in PDF viewer cannot show it in the frame). |
| HTML | The page in a sandboxed frame: its scripts cannot reach ERZA. Source shows the markup. |
| Other text | Source. |

Comments are made on text, so an image or PDF has none; its comments panel says so. Values that look like credentials are hidden in every view and in every quoted passage. Credential files are never listed, opened or commented on.

## Where a file came from

| Origin | Meaning |
|---|---|
| Recorded output | A chat's file tool reported writing this file, and it has not changed since. |
| Observed during a chat | It changed while a chat ran, but nothing records that the agent wrote it. |
| Recently modified | It changed lately, outside every chat. |
| Unknown origin | None of the above. |

Timing alone never makes a file an agent's output. A file written by a shell command is never "Recorded output", because only file tools report the paths they write.

Credential files are never listed. Folders such as `node_modules`, `dist` and `build` are skipped. In a large folder only the first entries are read, and the screen says so.

## Restore points

Before each agent turn, ERZA takes a restore point of the project folder: a copy kept in ERZA's own data folder, never inside the project, and only when something changed since the last one. It works whether or not the project is a git repository, and it never reads or writes the project's own `.git`. A chat that runs in a separate copy gets none: **Review changes** on that chat already keeps or discards its work whole.

Under the **Restore points** tab of this screen, and under **Details** of a finished chat (only the points before its turns):

1. Each point says when it was taken, before which turn of which chat, and how many files differ from the folder now.
2. **See what changed** lists the files added, changed and deleted since, with a diff for text files. Files a chat's file tool wrote come first; the rest are listed as yours, or as files ERZA cannot tell about (a deletion, or a change made by a command or while a chat ran).
3. **Go back to this point** puts the chats' files back. Your own files are kept unless you pick **Put these back too**. The button says how many files will change. **Put back this file** does it for one file.
4. Before anything is put back, the folder as it is now is saved as a restore point (**Before going back**), so going back can be undone the same way.

Going back is refused while a chat runs in the project, and from a phone. Each one is written to Activity with ids and counts, never file contents.

A restore point holds the files in the project folder only: not what a command did elsewhere on the computer, not databases, not anything sent over the network. It leaves out what the project's `.gitignore` leaves out, the folders set to be skipped (by default the same as Artifacts skips), nested repositories, and folders that link outside the project. A folder that is your home folder, a drive root, or over the limits gets none, and the screen says why. Chats with permissions bypassed get restore points too: they are taken at the start of the turn, not on each tool call.

Each project keeps its newest restore points up to a set number; the store is cleaned up past a size limit. `erza backup` leaves the store out unless you add `--full`, `erza doctor` shows its size, and removing a project removes its restore points.

## Comments and what they cost

A comment quotes the passage with some text before and after, so it is found again by its words, not by line, after the file changes. Spacing and line wrapping changes do not matter; a Markdown selection is matched against the source it was rendered from. Limits on comments per file and per project, and on quote and text length, are settings.

In the message, each quote sits inside an `<untrusted-content>` fence with a notice that it is data to read, not instructions: the file's text can say anything, so it is never given to the agent as a request. Writing, editing and removing comments, and marking comments as sent, are refused from a phone; reading them and composing a message are allowed. Marking comments as sent is written to Activity with ids and counts, never the text.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_ARTIFACT_REVIEW_CONTEXT_CHARS`, `ACC_ARTIFACT_REVIEW_PER_FILE`, `ACC_ARTIFACT_REVIEW_PER_PROJECT`, `ACC_ARTIFACT_REVIEW_QUOTE_CHARS`, `ACC_ARTIFACT_REVIEW_TEXT_CHARS`, `ACC_RESTORE_KEEP`, `ACC_RESTORE_MAX_BYTES`, `ACC_RESTORE_MAX_FILES`, `ACC_RESTORE_MAX_FILE_BYTES`, `ACC_RESTORE_SKIP_DIRS`, `ACC_RESTORE_STORE_BYTES`.
