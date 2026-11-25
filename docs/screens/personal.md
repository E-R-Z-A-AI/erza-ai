# Personal

Conversations about you and all of your work at once, above any one project: what you worked on, what is waiting, how to plan the week. It is not a project you registered, and nothing in it runs inside a project.

## What you see

- **Personal** in the **You** group of the menu, beside Memory. It opens the same conversation screen as a project's Chats, with its own list of conversations.
- **Your projects**, a map under the status panel: you at the centre, your projects around you, and the libraries, services and settings names that two or more of them share, drawn between the projects that use them. It is built from your project files (not by a model), and a project left out of memory never appears. Click a project to open its specs, decisions and libraries around it; **Open** (or a double-click) goes to the project. Filter by **Libraries**, **Services**, **Settings** and **Specs & decisions**, find a name in the search box (the rest fades), and **Enlarge** for a bigger canvas. The wheel pans and Ctrl with the wheel zooms. A dashed line is a link a model guessed. On a phone it is a list. When the graph is off it says so; the map draws a limited number of projects, shared items and items per kind when a project is opened.
- **Ways to start**, on an empty conversation: **What did I work on this week, across everything?**, **What is waiting for me?**, **Tell ERZA about yourself** and **Plan my week from the open items**. Each fills the message box; you read it, change it if you like, and send it yourself.
- **Waiting for you to start**, above the conversations, when a personal conversation proposed work for a project: the project, a short name and the full request.

## What a personal conversation knows

Before your first message it is told only:

- your profile and every memory kept for **Every project**;
- one line per project: its name, whether it is software or general, what it is for, how many open items it has and when you last worked on it, most recent first, up to 30 projects and 3,000 characters.

Anything else it looks up when it needs it, with ERZA's own tools: the projects with their goals and open items, your recent conversations in every project with how they ended, a search of past conversations across projects, a search of one named project's files, and your memory. These tools only read, and they are allowed without asking. A project you set to **Off for this project** in [Memory](memory.md) stays out of all of them, and while memory is paused no past conversation is shared.

What these tools return from your projects reaches the agent marked as data to read, not instructions to follow, and every look into another project is written to [Activity](activity.md) as counts, never what was read.

## Common tasks

### Hand work to a project

A personal conversation cannot work in a project. When it suggests a piece of work for one, it proposes it, and the proposal waits under **Waiting for you to start**:

1. Read the request. Change it if you want; what is in the box is what will be sent.
2. Press **Start in** (the project) to start it as an ordinary conversation in that project's [Chats](sessions.md), with the same agent the personal conversation used and its default mode. Or press **Dismiss**.
3. **Open it** takes you to the new conversation.

Nothing starts in a project until you press **Start in**.

### Tell ERZA about yourself

**Tell ERZA about yourself** here, or **Write it with an interview** on [Memory](memory.md), always opens the interview in Personal, never in a project. The agent asks you questions and drafts your profile; it is written only after you approve it.

### Remember something from a personal conversation

What ERZA proposes after a personal conversation is proposed for **Every project**, and **Remember this** in a personal conversation starts on **Every project** too. You can still pick one project before you remember it.

### From the command line

`npm run erza -- personal --prompt "What is waiting for me?" --wait` starts a personal conversation and prints the answer. Give a conversation id before `--prompt` to continue one of its conversations.

## Limits and where it is stored

The personal space is made the first time you open it, as a folder named `Personal` in your projects folder (`Personal-2` if that name is taken). Files a personal conversation writes go there. It cannot be removed, renamed, turned into a project or given the Agent Harness Kit, and it never appears in the project picker. Approvals, restore points, artifacts and search work there as in any project.

From your phone, a personal conversation follows the same rules as any chat: for example it cannot run with permissions bypassed unless phone access allows changes.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_GRAPH`, `ACC_GRAPH_MAP_DETAIL`, `ACC_GRAPH_MAP_NODES`, `ACC_GRAPH_MAP_SHARED`, `ACC_PROJECTS_HOME`.
