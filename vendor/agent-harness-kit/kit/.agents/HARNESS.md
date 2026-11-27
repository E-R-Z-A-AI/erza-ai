# HARNESS — what holds in this repository, and what makes it hold

For a person or an agent asking "how is work done here and what stops it going wrong". What must hold is enforced by
the harness (hooks, deny rules, the commit check, CI), not by text; the always-loaded `AGENTS.md` holds only what the
code cannot show. Docs are written for people and updated when a change closes, never forced on every session.

## Profiles

The installer stamps the profile in `.claude/harness-kit.version` (`profile=core|full`); `doctor` prints it.

| Part | core | full |
|---|---|---|
| Completion gate, commit check, CI steps, deny defaults | ✅ | ✅ |
| `AGENTS.md`, `handoff/`, `decisions/`, `specs/`, `proposals/`, `skills/` | ✅ | ✅ |
| Task contracts with accept commands, metrics | ✅ | ✅ |
| Claims and leases (`tasks claim`, `release`, `claims`) | ❌ refused | ✅ |
| `map/` and `modules/` | ❌ not installed | ✅ |

## What holds, and which mechanism holds it

| What must hold | Enforced by | When |
|---|---|---|
| Product code that changed has a recorded check of its current content | completion gate (Stop hook) | every stop; blocks once |
| A task changes only its `writes` | completion gate (git state) and commit check | stop, commit |
| A task cannot change its own `contract.json`, or `CONTRACT.md` beyond `state` | completion gate and commit check | stop, commit |
| Protected paths change only with the owner's approval | commit check: `Approved-by:` trailer | commit, CI |
| `decisions/` changes only with the owner's approval | commit check: `Approved-by:` trailer | commit, CI |
| No credential in a known format, no literal from the private blocked list | commit check | commit, CI |
| A commit that changes product code says what ran (`Check:` line) | commit check, a warning, not a refusal | commit, CI |
| Secret files are not read; no force push, hard reset or `git clean -f` | `permissions.deny` in `.claude/settings.json` | every tool call (Claude Code) |
| A task in review has evidence that still holds | `tasks check -Execute` | CI |
| A task's `updates_docs` were updated in the same change | `tasks accept` | accept |
| Wiring, scopes, contracts and knowledge files are sound | `doctor` | CI, on demand |

Not enforced, and said so: what a session writes in its reply, whether a doc is good. The drift
report flags, a person decides.

## The hooks

Three, wired for Claude Code in `.claude/settings.json` and for Codex in `.codex/hooks.json`, both through one
launcher: `git -c "alias.harness-hook=!sh .claude/hooks/run" harness-hook <name>`. Git starts `run` with its own `sh`
on every OS; `run` picks PowerShell 7, then Windows PowerShell 5.1 (Windows only), then the bash port
(`HARNESS_INTERPRETER` forces one). Each hook is a `.ps1` with a `.sh` port beside it; `tests/run.ps1` runs one table
of decisions against every interpreter.

| Hook | Event | Does |
|---|---|---|
| `session-brief` | SessionStart | records the git baseline (HEAD and the blob of every file already dirty); prints what the gate asks for, where lessons go, the open streams, warnings |
| `guard-edits` | PreToolUse on Edit, Write, NotebookEdit, apply_patch | decides per finding, with the reason shown: a path outside the open task's `writes` is denied (the contract is explicit; the way out is a `## Scope request`), a protected path asks the user (they may have requested that edit). A write through the shell is not seen here; the commit check and the gate read git state for those |
| `completion-gate` | Stop | compares git state with the baseline, so shell writes count. Product files changed and no recorded check covers their current content: blocks once, naming the command to run from the repository root |

**The gate in detail.** Product files are those matching `productPaths` in `.agents/harness/scopes.json` (default:
everything outside `.agents/`, `.claude/`, `.codex/`, `.git/`). The command it names is scoped by the scopes that own
the changed files (`sh .claude/scripts/workflow/workflow verify -Execute`, with `-Base <commit>` when the session
committed). A changed file an open task's `writes` name is owed that task's `accept` commands (`sh .claude/scripts/workflow/workflow tasks accept <S-xxx/T-xxx>`), not the scope's; the scope's commands cover the rest. A command with `"full": true` in scopes.json is the slow, whole-project one: `verify` and the gate skip it, `verify -Execute -Full` runs it. A command that needs Docker or other host resources is marked host-only: `"hostOnly": true` in scopes.json, or listed under `accept_host` in a task's contract.json (beside `accept`, not in it). In a session that sets `HARNESS_ISOLATED=1` (ERZA's container has no Docker) `verify` and the gate skip a host-only command and `tasks accept` records it as NOT RUN, to be run by the host gate after the card; anywhere else `tasks accept` runs `accept` then `accept_host`, and `hostOnly` commands run like any other. To approve the gate's commands by rule, allow exactly `sh .claude/scripts/workflow/workflow verify -Execute` (ERZA adds that rule for a project when it installs the kit) and, per task, `sh .claude/scripts/workflow/workflow tasks accept <S-xxx/T-xxx>`; a wildcard over `tasks accept` is too wide for most rule engines. A recorded check is one the harness ran: command, exit code, duration, time and the blob of each file it
covers, in `.agents/metrics/events.jsonl`. `verify -Execute`, `tasks accept`, the claim baseline and `tasks check
-Execute` run through one runner, so inline work and task work share one verification path. A check run by hand
records nothing. The gate respects `stop_hook_active` (one block per stop attempt) and fails open, with a message and a
`fail-open` event, when it cannot evaluate: no baseline, input that is not JSON, no command configured for the changed
files, an internal error. A folder that is no git work tree but holds repositories is not one of those cases: the installer refuses it, and the gate blocks (`block-parent-folder`) naming the repositories, because failing open there would hide every change. Its wording is "existing checks passed", never "verified".

## The commit check

`workflow commit-check` runs as the clone's `commit-msg` hook, so it sees the staged change and the message. The
installer puts it into a git work tree (`-NoCommitHook` skips that); every other clone runs
`workflow commit-hook install`, and the session brief and `doctor` warn where it is missing. In a linked worktree the hooks folder is the clone's own, shared by every worktree: a tree without the kit exits at once and checks nothing, and the install, the brief and `doctor` say so; `commit-hook install -LocalHooks` gives that worktree its own hooks, only when asked. An agent can still pass
`--no-verify`, which is why CI runs the same rules over the pushed commits. A stale generated index never refuses a commit: the `pre-commit` hook (`workflow refresh-index`, installed with the commit hook) rebuilds it and stages it so the commit carries it (a task's worktree leaves it to the orchestrator); the commit-msg check only warns where that hook is missing.

**Commit messages.** A subject, then a `Why:` line (the reason, in a sentence) and a `Check:` line (what ran and its
result, or `Check: not run` and why). The commit check warns when product code changed and no `Check:` line is
there; `workflow metrics` counts commits with one, and commit bodies that say work was not run.

## CI

`doctor` warns until a CI file runs these three steps. On GitHub Actions:

```yaml
- uses: actions/checkout@v4
  with: { fetch-depth: 0 }
- run: pwsh .claude/scripts/workflow/workflow.ps1 doctor
- run: pwsh .claude/scripts/workflow/workflow.ps1 tasks check -Execute
- run: pwsh .claude/scripts/workflow/workflow.ps1 commit-check -Range origin/${{ github.base_ref || 'main' }}..HEAD
```

A weekly drift report needs no CI permission to write: run `workflow drift` on a schedule (cron, Task Scheduler, a
scheduled agent) in a clone, and read `.agents/proposals/inbox/`.

## Deny defaults

`.claude/settings.json` ships eight `permissions.deny` rules: reads of `.env`, `.env.*` and `secrets/`, and
`git push --force`, `git push -f`, `git reset --hard`, `git clean -f`, `git clean -d`. The installer adds a missing
rule and never removes one. **Bash rules match the command text**, not what it does: `git -C x push --force` or a
script that force-pushes passes them, so they stop the common slip, not a determined agent; the commit check and CI do
not depend on them. Codex has no equivalent in `hooks.json`.

## Docs without per-session maintenance

- **Update on close.** A task contract lists `updates_docs`; `tasks accept` fails while one of them is unchanged since
  the task's contract was first committed. `tasks check` errors when `writes` does not cover a listed doc.
- **Drift report.** `workflow drift [-Since '7 days ago']` compares each doc a scope names (`docs` in scopes.json) with
  the commits under that scope's paths in the period (a doc several scopes name counts once), and searches those docs
  and `AGENTS.md` for repository paths that no longer exist (a path named on several lines counts once; a token such as
  `@app/core/x` or `@scope/pkg/src/x` is resolved through the repository's own tsconfig `paths` and workspace names). The output and the report separate docs behind their
  code, named docs that do not exist, and stale references. Findings go to `.agents/proposals/inbox/drift-<date>.md`; no
  doc is edited.
- **Decisions are human-owned.** See the commit check above.
- **Lessons are proposals.** `workflow propose "<at most five lines>" -Session <id>` writes one file to
  `.agents/proposals/inbox/`; `workflow proposals accept|reject <file>` moves it. Applying an accepted lesson to a doc
  is the owner's edit.

## Metrics

Every mechanism records what it did, one JSON line per event in `.agents/metrics/events.jsonl` (git-ignored, moved
aside to `events.1.jsonl` past `metricsMaxBytes`): time, session id, tool, model when known, paths, decision, and for
a hook its latency in ms from the launcher's start (interpreter start included). Recorded: sessions, gate blocks and
fail-open events, every check (command, exit code, duration, the files it covers), edit warnings, commit-check
outcomes and what they found, task accept results, drift findings, proposals created, accepted and rejected, and per
session the token usage, model and visible permission denials parsed from the runtime's transcript at each stop
(cost too, when `modelPrices` in `context.json` has a price per million tokens for the model). Never file contents,
transcript text or secret values. The transcript is read under PowerShell; the bash port records no usage.

| Command | Does |
|---|---|
| `workflow metrics baseline` | git-derived counts for the 14 days before the install date in the stamp, into `.agents/metrics/baseline.json` |
| `workflow metrics git -Since <date>` | the same counts for a period: commits, docs-only, fix-like, with a `Check:` line, bodies saying work was not run |
| `workflow metrics report -Since <date>` | a table of the events and git counts since the date, beside the baseline; also written to `.agents/metrics/summaries/<date>.md` |

`install.ps1 -CommitMetricsSummaries` keeps the event log ignored but lets the summaries be committed, for a weekly
record the team shares.

## Several agents at once

A task contract (`.agents/tasks/README.md`) gives a delegated or parallel piece of work its scope in prose
(`CONTRACT.md`) and what it is held to in `contract.json`: `writes`, `accept` (at least one command that checks the
goal itself, which `tasks check` warns about) and `updates_docs`. The task cannot change `contract.json`; of
`CONTRACT.md` it changes only `state`. `size: large` makes the worker list open decisions and ask before coding.
Create one with `workflow tasks new S-001/T-001 "title"`; it copies `_TEMPLATE` and fills the ids and title.
One task, one worktree, one branch. Under `full`, `tasks claim` gives a task one holder across
every worktree of the clone, with the agent identity a launcher sets (`HARNESS_AGENT`, `HARNESS_MODEL`,
`HARNESS_SESSION`, `HARNESS_PARENT`).

## Where things live

| Path | Holds | Replaced by `install.ps1 -Update` |
|---|---|---|
| `.claude/hooks/`, `.claude/scripts/`, `.claude/skills/harness-kit/`, `.claude/commands/harness-*` | the engine | yes |
| `.claude/settings.json`, `.codex/hooks.json` | wiring and deny rules, merged additively | merged |
| `.agents/harness/` | what the repository tells the harness: `scopes.json`, `context.json` | no |
| `.agents/metrics/` | the event log, git-ignored | no |
| `.agents/specs/sources/` | the product requirements (`PRD-{name}.md`, `_PRD-TEMPLATE.md`) the specs come from, kept word for word | no |
| `AGENTS.md`, the rest of `.agents/` | the repository's own content | no |

`workflow.ps1` commands and settings: `.claude/scripts/workflow/README.md`.
