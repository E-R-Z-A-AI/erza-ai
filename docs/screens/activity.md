# Activity

What you, your agents and ERZA changed, newest first: approvals, chats, connections, projects, memory and more. Each entry is sealed to the one before it, so a changed or missing entry shows.

## How the seal works

Every entry carries a hash that covers the entry before it. If someone edits or deletes an entry in the log file, the chain breaks at that point and ERZA says so. The log lives in the data folder (`audit.ndjson`); when it grows past 5 MB it rolls over and one older file is kept.

| Notice | Meaning |
|---|---|
| The log is intact | Every entry is as it was written, from the first one (or from the oldest one still kept after a roll-over). |
| The log was altered at entry N | That entry and every one after it cannot be trusted. |
| Nothing recorded yet | No entries. |

Secrets are removed from entries before they are written. Model calls are noted without their content, and Ask ERZA requests only as a fingerprint.

## Common tasks

1. Check the notice at the top.
2. Filter by **Area** (approvals, chats, MCP, harness, projects, memory, skills, schedules, packs, isolation, models, assistant, audit, remote, team, agents, providers, settings) or by **Project**.
3. Press **Refresh** to load new entries.

Each entry shows who did it (**You**, **Agent** or **ERZA**), when, the result, the project and a short detail. Entries of removed projects show "A removed project".
