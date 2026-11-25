# Enforcement — what binds and where its data lives

Text decays because nothing notices when it goes wrong. The harness notices: three hooks, the commit check, `doctor`
and CI. The whole table is in `.agents/HARNESS.md`. What this repository supplies is data, in
`.agents/harness/scopes.json`. Write there and nowhere under `.claude/`: the runtime refuses unattended edits to
`.claude/`, and `install.ps1 -Update` replaces every script.

## What the hooks read

| Hook | Event | Reads from `scopes.json` |
|---|---|---|
| `session-brief` | SessionStart | `commands` (what the gate will ask for) |
| `guard-edits` | PreToolUse | `protectedPaths` (asks the user), and the open task's `writes` (denies) |
| `completion-gate` | Stop | `productPaths`, the owning scopes' `verification` and `commands` |

Both Claude Code (`.claude/settings.json`) and Codex (`.codex/hooks.json`) wire one launcher, `.claude/hooks/run`.

## `scopes.json` fields you set

- `commands`: the exact CI commands. A scope with no `verification` is a warning; a command no scope names is another.
  A scope that really has no check stays without one and the report says so.
- `scopes[].verification`: command names, run in the order written, in whatever checkout the session has (often a
  worktree where nothing was restored). When CI restores or installs in a separate step, that command comes first.
- `productPaths`: a regex over repository-relative paths. Files it matches, once changed, need a recorded check. Default:
  everything outside `.agents/`, `.claude/`, `.codex/`, `.git/`.
- `protectedPaths`: `[{pattern, reason}]`. A staged change to a match needs an `Approved-by:` trailer in the commit
  message. Defaults cover `.env*` and `secrets/`. Add applied migrations, generated code, vendored folders, lockfiles
  where the owner must approve change.
- `scopes[].docs`: docs that describe the scope's code. `workflow drift` names the ones that fell behind.

## Deny rules

`.claude/settings.json` ships eight `permissions.deny` defaults (secret reads, force push, hard reset,
`git clean -f` and `-d`); the installer adds missing ones and never removes one. They match command text, so they stop
the common slip, not a determined agent. Add a repository's own dangerous commands there, such as applying
migrations or deploying.

## CI

`doctor` warns until a CI file runs `doctor`, `tasks check -Execute` and `commit-check -Range`. The snippet is in
`.agents/HARNESS.md`; adding it is the owner's edit, so list it in the report.
