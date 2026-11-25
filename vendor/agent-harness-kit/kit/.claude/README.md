# `.claude/` — what goes where

| Mechanism | Use it for | Loaded |
|---|---|---|
| `./CLAUDE.md` -> `@AGENTS.md` | Project facts and standing rules, shared by every AI tool | Always, at launch |
| `.claude/rules/*.md` | Rules for one area, scoped by `paths:` frontmatter | Only when a matching file is touched |
| `.claude/skills/` | Repeatable multi-step procedures invoked as `/name` | Only when invoked |
| `.claude/hooks/` + `settings.json` | `session-brief`, `guard-edits`, `completion-gate`, one launcher `run`; `permissions.deny` defaults | Shell-enforced, not advisory |
| `.claude/scripts/workflow/` | Questions a hook cannot answer per edit: which checks a change needs, which docs fell behind | On demand |
| `.codex/hooks.json` | The same hooks for Codex, through the same launcher `.claude/hooks/run` | Codex sessions |

A rule ignored twice is a missing line; ignored after that it belongs in a hook or a check. A procedure longer than
five steps belongs in a skill. A rule true for one directory belongs in `rules/` with `paths:`. Anything a linter
enforces, or that git history already records, belongs in neither.

The whole picture: `.agents/HARNESS.md`.
