# Kit

The Agent Harness Kit in the selected project: what it does there, what it is guarding right now, and its files. Everything on this screen is read from the project's own files. It sits next to [Harness](harness.md) in the project menu: Harness shows the work agents record, Kit shows the setup that guards that work.

Kit is shown for software projects. An old `#/kit` link opens the Kit of the project you last had open.

## What you see

- **What it does here**: three to five short lines, each one true only because the matching kit files are in this project (for example, "Stops Claude Code and Codex from changing files outside the task they are on" appears only when both have their guards installed).
- **Kit 2.0**: ERZA recognises it by its version stamp (`.claude/harness-kit.version`) and the completion gate (`.claude/hooks/completion-gate.ps1`). **What it does here** then says the kit stops Claude Code and Codex once before ending a chat that changed code with no recorded check, or changed files outside the task. Both agents share one gate: Codex runs `.claude/hooks/run`. A kit without both files reads as before: a writes guard per agent, with a copy under `.codex/hooks/`.
- **Who it guards**: one row per agent, each with a state word.
  - **Claude Code** and **Codex**: **Working** (seen guarding a chat started from ERZA), **Set up** (in place, not yet seen running), **Off**, or **Not checked yet**. Codex runs the guards only after you trust them in Codex under `/hooks`; ERZA cannot see that, so it stays **Set up**.
  - **Other agents**: **Rules only**. Any agent that reads `AGENTS.md` gets the rules, but nothing enforces them.
  - **Commits**: shown only when the project has a git hook that runs the kit's check: the `commit-msg` hook of kit 2.0, which reads the message for `Approved-by:` and `Check:` lines, or the `pre-commit` hook of an earlier kit.
- **Checks**: **Last check** (did the build and tests pass, and when) and **Kit health** (does every part of the kit check out).
- **Work that holds files**: open tasks, the files each may change, and which agent holds it. A hold that ran out says so; another agent may take that task over.
- **What happened lately**: recent decisions, handoffs, finished tasks, and commits that changed the kit's files in this project.
- **Its files here**: the kit's files in the project (`AGENTS.md`, `CLAUDE.md`, `.agents/`, and the kit's parts of `.claude/` and `.codex/`), each with a one-line explanation. A file the kit does not know says **Added by this project**. Click a file to read it: notes are shown as formatted text, settings and scripts as code with line numbers. Nothing can be edited here, values that look like passwords or keys are hidden, and long files show only their start.

## One clear next step

When something needs you, one box at the top says what and offers the action:

| Box | What it means | What the button does |
|---|---|---|
| **Add the Agent Harness Kit** | The project does not have the kit yet. | **Install the kit…**, then confirm. Writes the kit's files; nothing is committed. |
| **A newer Agent Harness Kit is available** | The kit has changed since this project installed it. | **Update the kit…**, then confirm. What the project filled in is kept. |
| **A guard is off** | A guard is not switched on for Claude Code or Codex. | **Put the guards back…** runs the same update, which puts the wiring back. |
| **Finish setting up the kit** | The kit does not know the project's parts yet. | **Finish setup with /harness-init** opens Chats with `/harness-init` typed in; nothing starts until you send it. |

Installing and updating need PowerShell and Git, and are refused from your phone.

## Advanced

Turn on **Advanced** at the top end of the screen for the technical view. ERZA remembers the choice in this browser.

- **Source and version**: where the kit comes from (**Built into ERZA** with its version, or the folder the kit setting points at), the version installed here, and whether the project is current.
- **Kit changes since this install** and **Recent kit source changes**: commits in the kit itself. The built-in copy carries the kit's change list up to its latest release; a project installed from a kit newer than that shows only its version.
- **What `install.ps1 -Update` would do**: each kit file as **Replaced**, **Added**, **Merged**, **Unchanged** or **Kept**. A freshly installed or current project shows no **Added**, **Replaced** or **Merged**; a core install does not list the `full` profile's `map/` and `modules/` skeletons.
- **Kit numbers** are not here: they are on the [Dashboard](dashboard.md), under **Kit numbers**.
- **Kit report**: the kit's doctor errors and warnings, which hooks are wired for Claude and Codex, the raw report, and **Read again**.
- **File fingerprints**: each file's size and the start of its SHA-256, beside the files.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_KIT_DIR`.
