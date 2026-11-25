# skills/ — one copy of each skill, for every harness

A skill every agent should have lives here as `<name>/SKILL.md` (plus the files it names), once, tool-neutral.
`workflow skills sync` copies each one into the folder each harness reads (`.claude/skills`, `.gemini/skills`; Codex
reads this folder itself); `workflow skills check` and `doctor` fail when a copy differs. Edit here, never in a copy.
The mirrors are plain files, not symlinks, so they work on Windows and survive git. Add `skills.mirrors` to
`.agents/harness/scopes.json` to change the folders. A skill that belongs to one harness stays in its own folder.
