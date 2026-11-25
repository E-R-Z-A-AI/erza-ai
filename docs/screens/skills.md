# Skills

A skill is written instructions an agent can follow for one kind of work, in a folder with a `SKILL.md` file. Turn one on for a project and its chats can use it. ERZA never runs a skill's scripts.

![The Skills screen with a skill open](../assets/skills.webp)

## Where skills come from

ERZA finds skills where they already are: `~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`, your installed Claude Code plugins, each project's own skill folders, folders you add under **Skill folders**, [packs](packs.md) you add, and skills you [merge](packs.md#merge-duplicate-skills). Only the head of each file is read for the list. Press **Rescan** after you add one on disk.

## Common tasks

### Find a skill

Type in **Search name, description, collection**, or filter by **Source** (Yours, Plugin, Repository) and **Collection**. Tick **On in …** to see only the skills turned on for the current project.

Click a skill to open its details: **What it would bring** (scripts, links, mentions of secret locations), its **Instructions**, the skills it names and that name it, and under **Details** its file and fingerprint.

### Turn a skill on for a project

Select it, then press **Turn on for …** (or **Turn on** in its row). New chats in that project are told the skill's name, purpose and file. **Turn off for …** undoes it.

### Use a skill right now

Press **Use it in …**. A new chat opens with "Use the … skill to " already typed.

### Add a skill folder

Open **Skill folders**, type an absolute path or **Browse**, then **Add folder**. ERZA only lists what is in it and changes nothing there. Up to 50 folders.

### When a skill changed

A turned-on skill whose files changed shows **Changed**. Read what changed, then **Accept this version** to keep using it, or turn it off.

### Improve a skill that keeps going wrong

When chats that opened a skill went wrong (they failed, stopped at a limit, or ended on a failed command), the skill's panel says how many. **Draft an improvement** lets the chat model read the latest few of those chats (what you asked, how each ended, the commands that failed and the final reply, with secrets hidden) and rewrite the skill. You see the before and after, can edit it, and nothing changes until you save. A skill that is not in your own skills is saved as your own copy. The Dashboard shows the same count next to each skill under **What ERZA knows**.

## Suggestions when you start a chat

In a new chat, under **Skills for this chat**, ERZA suggests the skills that fit your task:

1. It ranks skills by your words, and by meaning when an embeddings service is set up on [Models](models.md).
2. It adds a skill that a top pick names in its own instructions.
3. If a chat model is set up, it rereads your task and keeps only the skills it needs (the line says **Refined by intent**).

ERZA also reads what the project is made of (its manifests and source files). A skill for a stack the project uses is lifted a little; in library-wide suggestions (`includeLibrary` on the recommend API), a skill for a language or framework the project has no files for is shown lower, with the reason ("for Flutter/Dart; this project has none"). A project with no code is left alone, and a skill you turned on is never moved down.

When the chat model and search by meaning both answered, only the suggested skills are pre-selected; **Use all enabled** brings back the rest. When no skill is needed, none is selected. Without a chat model, suggestions are by words only.

Your unsent draft goes to a **cloud** chat model only if you tick **Refine by intent while I type**. That choice is off by default.

The strategies were measured on real tasks; see the [skill routing benchmark](../skill-routing-benchmark.md).

## Several skills as steps

When you tick two or more skills yourself, they show as **Run as steps, in this order**. Each step says why it sits where it does: a line quoted from one of the skills ("run pm-personas first"), or the kind of work (explore, plan, build, write, review). When neither says anything, the line says the skill keeps its place, and the order is yours.

- Move a step with its arrow buttons or by dragging it. **Use ERZA's order** puts back the proposed order.
- **Drop** a step with its cross; **Add a step** appends one.
- **May do the same step** and **Rules that may clash** quote a line from each skill. ERZA cannot tell whether they really clash; read both.
- Name the set and press **Save this set**. Saved sets of the project show above the list; one press fills the steps in the saved order. A skill no longer turned on is left out, and the line says so.

The chat is told the steps in its first message. No runtime enforces the order, so the chat's **Details** show each step as **Opened**, **Skipped** (its skill was never opened) or **Not opened yet**. Why this works the way it does: [Skill sets](../skill-sets.md).

## What the states mean

| Word | Meaning |
|---|---|
| On | Turned on for this project. |
| Off | Found on this machine; not turned on for this project. |
| Found | No project is selected. |
| Changed | Its files changed since it was turned on. |
| Suggested | Fits the task you are typing. |
| Differs from the Agent Skills spec | Its `SKILL.md` breaks a rule of the spec; it may still work. |
| Belongs to another project | A repository skill; it can only be turned on in its own project. |
