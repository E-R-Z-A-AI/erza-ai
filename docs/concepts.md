# Concepts

A short tour of the ideas behind ERZA. Each section links to the screen where you use it.

## What ERZA is, and is not

ERZA is a personal workspace for agent work that runs on your own computer. It does not have its own agent. It drives the runtimes you already have: **Claude Code** (through the Claude Agent SDK), **Codex** (through its app-server), **Gemini CLI**, **Grok Build** and **Antigravity CLI** (when installed), any **ACP agent**, and local models through **Ollama**. ERZA gives them your context, your skills and your tools, watches what they do, and asks you before anything risky happens.

There is one person and one workspace. There are no accounts, no sharing and no sync.

## Projects

A project is a folder. There are two kinds:

- **Software**: a git repository you register. If it carries the Agent Harness Kit, ERZA also shows its harness state (tasks, decisions, handoffs, verification).
- **General**: a plain folder for research, planning or writing, with a description, goals and open items. It needs no git and no PowerShell.

ERZA reads only folders you register. Nothing else on your computer is scanned. See [Projects](screens/projects.md).

## The seven layers of your agent setup

The [Dashboard](screens/dashboard.md) checks your setup layer by layer. Each layer is **Ready**, **Needs attention** or **Not set up**.

| Layer | What it is | Where you set it up |
|---|---|---|
| Identity | Who you are and how you want to be helped: your profile. | [Memory](screens/memory.md) |
| Context | What each project is about: its description, goals and open items. | [Projects](screens/projects.md) |
| Skills | Written instructions an agent can follow for one kind of work. | [Skills](screens/skills.md), [Packs](screens/packs.md) |
| Memory | Decisions, lessons, preferences and facts worth keeping across chats. | [Memory](screens/memory.md) |
| Connections | MCP servers that give agents tools, and the model services ERZA itself uses. | [MCP](screens/mcp.md), [Models](screens/models.md) |
| Verification | Proof that work is done: chat evidence and the kit's verification. | [Chats](screens/sessions.md), [Overview](screens/overview.md) |
| Automations | Prompts that run on a schedule. | [Schedules](screens/schedules.md) |

## Yours and this project's

Screens with no project open are yours: your keys, your defaults, your personas and your app accounts. Screens under a project are that project's. There is no switch between the two.

- A **preference** (the monthly budget, how knowledge is searched, iterations) follows your default until a project sets its own. The most specific value wins.
- A **limit** (the models a project may use, the data guard, what a persona may not do) can only be made stricter below you. A project never loosens what you set.
- A **grant** (letting a kind of step run without asking, Codex full access, trusted scripts) exists only where you wrote it, for one project, with a confirm. A new project gets the default set once, as a copy.

A persona or an app account is yours and is **placed** in projects: every project by default, or the ones you choose. Work in a project reads that project and what you placed in it. Only the personal space and your own screens read across projects. The floor, and the places ERZA protects, belong to no level and nothing loosens them. Project settings shows where every value comes from. A company level above yours is designed and not built.

## Chats, schedules and team mode

- A **chat** is one conversation with an agent in one project's folder. You watch it live, answer its approvals, cancel it, continue it, or hand it to another runtime. See [Chats](screens/sessions.md).
- A **schedule** runs a prompt as an ordinary chat at a time of day or every few hours, while ERZA is open. Nobody is there to approve anything, so scheduled runs use read-only modes and every approval request is denied. The run leaves its final text as a draft for you to read. With the executor and its Docker sandbox set up, a Claude Code schedule can also change files, in a separate copy that waits for your review. See [Schedules](screens/schedules.md).
- **Team mode** ran a lead agent that handed independent parts to sub-agents. New team runs are no longer offered; team chats started earlier stay readable.

## Approvals and risk tiers

When an agent wants to use a tool that is not already allowed, ERZA shows a card: **Needs your decision**. You choose **Allow**, **Allow for this chat** (when the runtime offers it) or **Deny**. The agent waits. If nobody answers within the approval time limit (10 minutes by default), the request is denied.

Each request carries a risk tier, assigned by ERZA from the tool's name. Nothing the agent says can lower it.

| Tier | Label | Examples |
|---|---|---|
| read | Reads files | Read, Grep, Glob |
| write | Changes files | Write, Edit |
| shell | Runs commands | Bash, PowerShell, sub-agents |
| network | Uses the network | WebFetch, WebSearch, the [agent browser](screens/browser.md) |
| external | External or unknown tool | MCP tools, any tool ERZA does not recognise |

Per project, you can set each tier to **Ask me** (the default) or **Allow and log**. Allowed calls still appear in the chat and in Activity. A per-tool rule on an MCP connection (**Allow**, **Ask** or **Deny**) comes first. See [Chats: approvals](screens/sessions.md#answer-an-approval).

## Documents

**Ask documents** on [Knowledge](screens/knowledge.md) answers a question from a project's PDF, Word, Excel, PowerPoint and text files. It cuts each file into **passages** at its headings, finds the best ones by words and by meaning, and writes an answer from them with the file and page of each. Docling reads the files, so it must be installed ([Prerequisites](prerequisites.md#for-documents)). [Documents benchmark](documents-benchmark.md) has the measured numbers.

## Kit numbers and drift

For a project with the Agent Harness Kit 2.0 or newer, the **Kit numbers** tab on the [Dashboard](screens/dashboard.md) shows the kit's own event counts, git counts and baseline, next to what its chats cost (read by ccusage). A kit older than 2.0 records no numbers, so only the cost shows; update the kit.

**Drift** is the kit's check that its docs still match the code. Each thing that no longer matches is a **drift finding**. ERZA can ask the chat model to **draft** a change to a doc for the findings. A draft is never written by itself: you read the before and after, and approve or reject it. If the doc changed after the draft was made, the draft is **stale** and nothing is written. A draft with an invented path, a removed line no finding names, or most of the doc rewritten, is not offered. A **weekly report** writes the project's week from git and the kit's numbers, for you only. See [Kit](screens/kit.md).

## ERZA tools per project

ERZA's own MCP server gives a project's chats search, outlines and memory. Each project turns it on or off, and sets a rule per tool, on [MCP](screens/mcp.md#erza-tools-built-in). A usage counter counts how often each tool is called, per day, without what was asked.

## Memory

Your **profile** and your **remembered entries** are told to every chat before your request, in Claude and in Codex alike. They are plain markdown files in the data folder. After a finished chat, ERZA can **propose** things worth remembering; none of it reaches a chat until you accept it. See [Memory](screens/memory.md).

## Skills

A skill is a folder with a `SKILL.md` file: instructions for one kind of work. ERZA finds skills where they already live (`~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`, Claude Code plugins, a project's own skill folders) and lets you turn them on per project. A turned-on skill is named, with its purpose and file, in the context of each chat; the agent opens the file itself. ERZA never runs a skill's scripts. When you start a chat, ERZA suggests the skills that fit the task. See [Skills](screens/skills.md).

## MCP connections

MCP (Model Context Protocol) servers give agents tools, such as a calendar or a database. ERZA lists the servers your runtimes already know, lets you add remote ones by address, and lets you **test** them, **trust** the ones a repository defines, **turn them on** per project and set **rules per tool**. When a server's tool list changes, chats stop getting it until you approve the change. ERZA also ships its own server, **ERZA tools**, for knowledge search, transcription, OCR and memory. See [MCP](screens/mcp.md).

## Providers and model categories

ERZA itself uses small model services for four jobs:

| Category | On screen | Used for |
|---|---|---|
| Embeddings | Search by meaning | Knowledge search across Arabic and English, skill suggestions |
| Transcription | Recordings to text | Voice input, transcripts of audio and video files |
| OCR | Text from scans | Scanned PDFs, photos, images |
| Chat | Quick assistant | Ask ERZA, memory proposals, skill suggestions by intent, merging skills |

A **provider** is a service you type in once (Ollama, LM Studio, whisper.cpp, OpenRouter, OpenAI and others) and then use for one or more categories. A service on this computer works as soon as it is set up. A service anywhere else is **cloud**: ERZA sends nothing to it until you give **consent** for that host. See [Models](screens/models.md).

## Honest states

ERZA never shows missing information as success. A few distinctions you will see everywhere:

- **Configured** means wired in settings; **Observed** means seen running in a chat started here.
- A **finished** chat is not an **accepted** task, and an accepted task is not a **verified** integration. Each has its own state.
- **Unknown**, **Not tested** and **Not configured** are states of their own, never hidden behind green.
- Every state is an icon plus a word, never colour alone.

The [Glossary](glossary.md) lists every word.
