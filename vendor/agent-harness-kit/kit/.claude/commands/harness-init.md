---
description: Read this repository end to end and fill the agent harness installed here, on any stack.
argument-hint: "[optional hints: a scope path, or an area to focus]"
---

Read `.claude/skills/harness-kit/SKILL.md` and follow it end to end for the repository rooted at the current working
directory: fill `AGENTS.md` and `.agents/harness/scopes.json` from the code, then run `workflow.ps1 build-index` and
`workflow.ps1 doctor`. `doctor` must end with zero errors before you report. Do the work in this session and start no
sub-agent.

When doctor is clean, commit the harness on its own: stage by explicit path only what the kit installed and what you
filled (`.agents/`, `.claude/`, `.codex/`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, and `.gitignore` or `.gitattributes`
where the installer changed them), never `git add -A`, in one commit titled for the harness. Skip it, and say so, when
the user asked for no commit or the folder is not a git repository.

Hints from the user, if any:

$ARGUMENTS
