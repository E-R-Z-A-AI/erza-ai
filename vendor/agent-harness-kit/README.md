# Agent Harness Kit

Drop this into a repository and it enforces what must hold while agents work there: a recorded check before a stop
that changed product code, a commit check that binds every committer, CI steps that bind every clone, deny rules for
the obvious accidents, and a metrics log to judge all of it by. Docs stay written for people and change when a change
closes, not on every session. Stack-agnostic; the scripts run under PowerShell 7 or Windows PowerShell 5.1, and the
hooks and the commands every change needs also have a bash port for machines with no PowerShell.

## Use it

```powershell
./install.ps1 -Target <path-to-repo>               # core profile; -Profile full adds claims, leases and maps
./install.sh ~/repos/my-project                     # any OS: install.ps1 if a PowerShell is there, else the bash port
```

Then, in that repo:

```
git add -A
sh .claude/scripts/workflow/workflow build-index      # picks pwsh, powershell.exe or the bash port
sh .claude/scripts/workflow/workflow doctor
sh .claude/scripts/workflow/workflow metrics baseline # git counts for the 14 days before install
```

From a PowerShell prompt on Windows, where `sh` is not on PATH, call `pwsh .claude/scripts/workflow/workflow.ps1
<command>`; the installer prints the line that works where it ran. In Claude Code, `/harness-init` fills `AGENTS.md`
and `.agents/harness/scopes.json` from the repository's own code; `/harness-sync` re-derives them when the code moved.
Codex users trust the project hooks once in `/hooks`.

## Profiles

| | core (default) | full |
|---|---|---|
| Completion gate, commit check, CI steps, deny defaults | ✅ | ✅ |
| `AGENTS.md` template, `handoff/`, `decisions/`, `specs/`, `proposals/` | ✅ | ✅ |
| Task contracts with accept commands and `contract.json`, metrics | ✅ | ✅ |
| Claims and leases for several agents at once | — | ✅ |
| `map/` and `modules/` | — | ✅ |

The profile is stamped in `.claude/harness-kit.version`. `-Update` keeps the stamped profile; a stamp from before
2.0.0 names none and moves to `core`.

## What is enforced, and by what

| What must hold | Mechanism |
|---|---|
| Product code that changed has a recorded check of its current content | Stop hook `completion-gate`, from git state, so shell writes count; blocks once and names the command |
| Protected paths and `.agents/decisions/` change only with an `Approved-by:` trailer | commit check (`commit-msg` hook, installed by default) and `commit-check -Range` in CI |
| No credential in a known format, no private blocked literal | commit check, CI |
| A task stays inside its `writes` and cannot change its own `contract.json` | completion gate and commit check |
| Secret files are not read; no force push, hard reset, `git clean -f` | `permissions.deny` in `.claude/settings.json` (Bash rules match the command text only) |
| A task's evidence holds, and its `updates_docs` changed with it | `tasks accept`, `tasks check -Execute` in CI |

The edit hook (`guard-edits`) denies a write outside the open task's `writes` and asks the user before a protected path; writes through the shell are not seen by it, so the commit check and the completion gate read git state too.
`.agents/HARNESS.md` in the installed repo has the whole picture, including the CI steps `doctor` asks for.

## Docs without per-session maintenance

A task lists the docs it makes wrong in `updates_docs`, and `tasks accept` fails until they change. `workflow drift`,
run weekly, writes the docs that fell behind their code to `.agents/proposals/inbox/` and edits nothing. A lesson an
agent wants kept is `workflow propose "<at most five lines>"`, a proposal until the owner accepts it.

## Metrics

`.agents/metrics/events.jsonl` (git-ignored) records every gate block, check, fail-open, commit-check outcome, accept,
drift finding and proposal, with hook latency, and per session the tokens and model read from the transcript (cost
when `modelPrices` in `context.json` prices the model). `workflow metrics report -Since <date>` prints a table and
writes a Markdown summary beside the baseline; `-CommitMetricsSummaries` lets the summaries be committed.

## Which shell do I need?

Every hook is wired as `git ... harness-hook <name>`: git starts `.claude/hooks/run` with its own `sh` on every OS, and
that launcher picks the first interpreter it finds; `HARNESS_INTERPRETER=pwsh|powershell|bash` forces one. Measured
on Windows 11 (median): an edit costs about 0.8 s of hooks under PowerShell 7 or 5.1 and 0.9 s under the bash port; a
stop about 1.1-1.7 s.

| On this machine | Hooks | Workflow commands | Installer |
|---|---|---|---|
| PowerShell 7 (`pwsh`), any OS | all | all | `install.ps1`, `install.sh` |
| Windows PowerShell 5.1 only | all; `doctor` warns | all | `install.ps1`, `install.sh` |
| bash and perl, no PowerShell | all, from the bash port; no token usage | `tasks new`, `tasks claim/release/claims`, `handoff show`, `commit-check`, `commit-hook` | `install.sh`, without `--replace`/`--plan` |
| none of these | the brief says `HARNESS OFF`; the commit check and CI still apply | none | none |

## Updates and replacing an earlier setup

`./install.ps1 -Target <repo> -Update` replaces the engine (hooks, scripts, skill, commands, `HARNESS.md`), deletes hook
scripts the kit no longer ships, merges wiring and deny rules additively, and keeps everything the repository filled
in. Values an earlier kit kept in `maintenance-rows.ps1` or an old guard script (product pattern, protected paths) move
into `scopes.json` once; the old files stay for their owner, and `doctor` names them.

`-Replace` moves an earlier kit or another agent setup (`.cursor/rules`, `.github/copilot-instructions.md`,
`GEMINI.md`, `.windsurfrules` and the like) into `.harness-archive/<UTC time>/` with an `ARCHIVE.md`, then installs
fresh; `-Replace -Plan` prints what it would move, as JSON, and changes nothing.

`.claude/harness-kit.version` records the kit version: the first line of `VERSION`, or `git describe` for a copy
without one. `CHANGELOG.md` says what changed in each version and why.

## Tests

`pwsh tests/run.ps1` installs the kit into throwaway repositories and asserts its behaviour, failure paths included,
with hooks run through a shell exactly as wired and one table of hook decisions run against PowerShell 7, Windows
PowerShell 5.1 and the bash port. `-Interpreter powershell` runs the kit under Windows PowerShell 5.1; `-Only <regex>`
runs matching groups. `tests/codex-smoke.ps1` checks the Codex runtime by hand, since Codex runs a repository's hooks
only after a person trusts them.
