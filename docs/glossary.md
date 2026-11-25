# Glossary

One English name per concept across ERZA's screens. When a concept had older or competing names, the **Replaces** column shows the names no longer used in visible UI text.

## Concepts

| Name | Replaces | Meaning |
|---|---|---|
| **ERZA** | Home, Chat (rail), Ask ERZA (as a place), Ask quickly | The main screen where you talk to ERZA, see your brief and answer cards waiting for you. |
| **Chat** (screen: **Chats**) | Session, Sessions, conversation (in headings) | One conversation with an agent inside a project or Personal. |
| **New chat** | New session, Start a session, Start a task, Your first task | Starts a new conversation with an agent. |
| **Project** | Registered folder, Registered repository | A folder ERZA works in: **Software** (a git repository) or **General** (a plain folder). |
| **Add a project** | Register, Register a repository, Registered | Adds an existing folder or creates a new project folder in ERZA without changing its files. |
| **Personal (no folder)** | Personal workspace | Your own space above projects for chats and notes that belong to no folder. |
| **Agent** | Runtime, Agent program, Agent profile | A program or model you can chat with and assign work to, such as Claude Code, Codex, an ACP program or a configured model. |
| **Model service** | Provider, API provider | A local or cloud service (such as Ollama or OpenRouter) typed in once to supply models for agents or ERZA's own jobs. |
| **Model job** | Model category | One of the four jobs ERZA does itself with a model: Search by meaning, Recordings to text, Text from scans, Quick assistant. |
| **Persona** | Role | An agent configured with a job, written instructions, skills and limits. |
| **Board** | Tasks board | A project's screen for work to be done, shown as cards an agent can start and you mark done. |
| **Card** | Work item, open item (on Board) | One piece of work on a project's Board. |
| **To do** | Open items (project brief) | Short notes of what still has to happen in a project, given to every chat in it as context. |
| **Rounds** | Sprints, Iterations | Fixed-length work periods on the Board for planning and reviewing a batch of cards. |
| **Big job** | Epic | A larger piece of work on the Board that groups several related cards. |
| **Apps** | Account connections | External accounts you connect once (such as Gmail, Slack or GitHub) for workflow steps. |
| **Connection** (screen: **MCP**) | MCP server | A tool server (Model Context Protocol) ERZA can reach to give agents extra tools. |
| **Workflow** | Automation flow | A repeatable sequence of steps combining agents, apps and your approvals. |
| **Schedule** | Recurring prompt, Automations (Dashboard layer) | A prompt or check that runs on its own on a timetable and leaves a draft for you to read. |
| **Background work** | Auto-indexing, background tasks | Quiet work ERZA runs when a project changes (such as keeping its summary up to date), only after you allow it. |
| **Proposal** (tab: **Proposals**) | Candidate memory, kit report | Something ERZA or the kit proposes for you to review (a memory, a Board card or a doc draft), never applied without your yes. |
| **Memory** | — | Your profile (**About you**) and remembered entries told to every new chat. |
| **Skill** | — | Written instructions an agent can follow for one kind of work. |
| **Pack** | Skill bundle | A ready set of skills from a trusted source, pinned to a fixed version. |
| **Approval** | Permission prompt | A request from an agent to take a risky step, waiting for your decision. |
| **Permissions** | Policy | A project's screen showing what can stop or allow an agent, and why. |
| **Mode** | Permission mode, sandbox mode | How much an agent may do without asking, such as Ask before acting or Read-only sandbox. |
| **Risk tier** | — | Reads files, Changes files, Runs commands, Uses the network, External or unknown tool. |
| **Artifacts** | Outputs | Files agents wrote or changed in a project, with changes and inline comments. |
| **Knowledge** | Docs index | Search across a project's code, documents and harness files, plus Ask documents. |
| **Map** | Code graph, dependency map | A visual map of your projects, their parts and the libraries they share. |
| **Activity** | Audit log | The sealed log of what you, your agents and ERZA changed. |
| **Details** | Technical details, Advanced facts | The collapsed section that keeps variable names, file paths and technical facts out of normal sentences until you open it. |
| **Cloud, Local** | — | A service on another host (needs consent) or on this computer. |
| **Data folder** | — | Where ERZA keeps its own files on this computer. |

## Actions

| Name | Replaces | Meaning |
|---|---|---|
| **Add project** | Register | Adds an existing folder to ERZA without changing anything inside it. |
| **Test it**, **Test again** | Probe, Check server | Starts or calls a connection or model service once to read what it offers; no tool is called. |
| **Trust it** | — | Allows a connection defined by a repository to run on this computer. |
| **Turn on**, **Turn off** | Enable, Disable (per project) | Turns a skill or connection on or off for new chats in a project. |
| **Approve** | — | Accepts a connection's tools or a skill's files as they are now; a later change holds it back until you look again. |
| **Give consent**, **Withdraw consent** | — | Your OK for ERZA to send requests to a cloud host off this computer, one per host. |
| **Use it for** | — | Points one of ERZA's model jobs at a model service. |
| **Allow**, **Allow for this chat**, **Deny** | — | Answers to an approval request. |
| **Ask me**, **Allow and log** | — | Approval policy for a risk tier. |

## Safety and harness

| Name | Replaces | Meaning |
|---|---|---|
| **Evidence** | — | What ERZA checked about a finished chat: files, commands, secrets and size. |
| **Floor** | — | Commands ERZA refuses in every mode without asking, such as wiping a disk or reaching ERZA's own token. [Security](security.md#commands-erza-never-runs) |
| **Allowlist** | — | For unattended runs, the only commands allowed to run; anything else is refused. |
| **Executor sandbox** | — | A throw-away Docker container that runs commands of an unattended run on an isolated copy of the project. |
| **Changes kept apart from your project** | Worktree | A separate git copy on its own branch so a chat does not touch your checkout. |
| **Pairing** | — | Giving a browser access through a one-time link that ERZA trades for a cookie. |
| **Owner chat** (status: **Paired**, **Not paired**) | Approve from Telegram | The one Telegram chat paired with ERZA to answer approvals; the Telegram area in Settings shows whether it is paired. |
| **Agent Harness Kit** | Kit | Built-in files and scripts ERZA can install into a software repository for task contracts, decisions, handoffs and verification. |
| **Harness** | — | A software project's specs, task contracts, decisions and lessons recorded by agents. |
| **Kit task** | Task contract | A task contract tracked by the Agent Harness Kit, distinct from a Board card. |
| **Kit numbers** | — | The Dashboard tab showing a kit project's event counts, git counts, baseline and chat cost. |
| **Drift**, **Drift finding** | — | Docs that no longer match the code, and each mismatch found by the kit's check. |
| **Doc draft** | — | A drafted doc update for drift findings, written only after you approve it. |
| **Weekly report** | — | A project's week in facts from git and kit numbers, written for you and never given to an agent. |
| **Ask documents** | — | The Knowledge view that answers a question from a project's documents with file and page citations. |
| **Passage** | Chunk | One piece of a document, cut at its headings, that search finds and an answer cites. |
| **Text layer** | — | Text carried inside a PDF, used to verify and repair Arabic extracted from scans. |
| **Reranker** | Cross-encoder | A local model that re-orders top search results against the question. |
| **Per-project tools** | — | ERZA's own tools, turned on or off with a rule per tool for each project. |
| **Usage counter** | — | Daily counts of screens opened and ERZA tools called, with no content stored. |
| **Frozen** | — | Left unchanged on purpose so existing behaviour stays stable. |

## States

| Name | Replaces | Meaning |
|---|---|---|
| **Ready**, **Needs attention**, **Not checked yet**, **Not installed**, **In use** | Available, Broken, Not tested (for agents) | The shared status words for every agent across ERZA, Models and Chats. |
| **Verified** | — | Checked and current. |
| **Failed** | — | A check or run failed. |
| **Warning** | — | Passed with something to look at. |
| **Stale** | — | Was verified, or drafted before the underlying doc changed. |
| **Missing** | — | Something required is not there. |
| **Not configured** | — | Not set up yet. |
| **Not checked yet** | Not tested | Never checked. |
| **Unknown** | — | ERZA cannot tell yet; never shown as success. |
| **Configured** | — | Wired in settings, not yet seen running. |
| **Observed** | — | Seen running in a chat started here. |
| **Ready**, **Needs attention**, **Not set up** | — | The state of a Dashboard layer. |
| **Recorded output**, **Observed during a chat**, **Recently modified**, **Unknown origin** | Observed during a session | Where a project file change came from. |

Every state is shown as an icon plus a word, never by colour alone.
