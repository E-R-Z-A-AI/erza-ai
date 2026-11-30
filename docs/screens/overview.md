# Overview

A project's front page. It opens on one box, **What should we work on?**, with what needs you and what is running in this project under it. Everything about the folder itself is under **Details**, and ERZA remembers whether you keep it open.

For a software project, Details shows the repository's real state and runs the Agent Harness Kit's own checks. For a general project it holds the project's description, goals and open items (see [Projects](projects.md#start-a-general-project)). **What runs here** moves out of Details while study mode is on, and the question about it is asked above the box.

## What Details holds

- The path, branch, commit, number of changed files and kit version.
- The **Agent Harness Kit** panel: install, update or replace (see [Kit](kit.md)).
- **What runs here**: what the folder would start by itself (see below).
- Five states: **Doctor**, **Evidence**, **Verification**, **Claude hooks**, **Codex hooks**.
- **Needs attention**, then the doctor's errors and warnings.
- **Harness operations**: the kit's checks, each with its last run.
- **Last verification run**, and links to chats, tasks, skills and artifacts.

A finished agent chat is not an accepted task, and an accepted task is not a verified integration: each has its own row.

## What runs here

A downloaded repository can carry hooks, MCP servers and skill scripts that start on their own when an agent works in it. This panel lists them before that happens. ERZA reads the files as text and runs nothing.

The panel opens with one line: how many entries would start by themselves, how many of them are not known, and how many instruction files the agent will read. While nothing waits for your review, the list itself is folded under **What is listed**; when a chat is waiting for your review it is shown in full.

Entries are grouped: **Hooks** (commands the runtime starts on an event), **Settings the folder applies** (every other key of its Claude Code settings files: tools allowed without asking, environment variables, helper commands, plugins), **MCP servers** (from `.mcp.json`, with the names of the variables each sets; none of them counts as known), **Skills that carry scripts**, **Files that could not be read**, and **Instructions the agent will read** (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, listed but not counted as code). Each entry shows the file it comes from and what it runs, with anything that looks like a secret hidden. **Known** means the file is the one in the Agent Harness Kit that comes with ERZA: byte for byte for a script, and the same data for a JSON file, since the kit's installer writes those again; **Not known** means it is anything else. A file that is not valid JSON is listed under **Files that could not be read**, never shown as empty.

The state beside the title is one of:

| Word | Meaning |
|---|---|
| Reviewed | You accepted the list, or everything on it is known. |
| Not reviewed | A new project, or a list that changed since you accepted it, with at least one entry that is not known. A chat here does not start until you press **Accept what runs** or start it in study mode. |
| Study mode | Chats here load none of the folder's own settings and cannot write. Turn it on or off with the button under the list. |

Accepting covers the commands as listed. It does not cover later changes inside a script a command runs: a script that changes while its command stays the same is not asked about again, so use study mode for a repository you do not trust.

Once a project is in study mode, a chat that started there before does not continue; start a new one.

A project you registered before this panel existed counts as accepted as it stands the first time it is read; the list is still shown. Accepting, and turning study mode off, cannot be done from a phone (see [Phone access](../security.md#phone-access)).

## Common tasks

### Refresh the harness state

Press **Reload report**. It runs the kit's `workflow.ps1 report -Json`; it also runs once when you open the project.

### Run a check

Under **Harness operations**, press **Run** next to **Run doctor**, **Check task contracts**, **Validate handoff streams**, **Check the generated index** or **Plan verification**. These only read.

### Run something that writes

**Rebuild the generated index** and **Run verification gates** show **Run…** and ask you to confirm first. The gates run the project's own code. A running operation can be stopped with **Cancel**.

## What the states mean

| Word | Meaning |
|---|---|
| Verified | Checked and current. For Evidence: every task in review or done has fresh evidence. |
| Failed | A check failed. |
| Warning | A check passed with warnings. |
| Stale | Was verified, but files changed since. |
| Missing | Something required is not there. |
| Not configured | Not set up in this repository. |
| Not tested | Never run here. |
| Unknown | ERZA cannot tell yet (for example, the report is not loaded). |
| Configured | Hooks are wired in settings, but not yet seen running. |
| Observed | Hooks were seen running in a chat started here. |

Operations show **Not run**, **Running**, **Passed**, **Failed**, **Error**, **Timed out**, **Cancelled** or **Not installed**.

Codex enforces a repository's hooks only after you trust them in Codex's `/hooks`; ERZA cannot see that trust, so it never calls Codex hooks verified because they are wired.
