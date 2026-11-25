# File shapes

The skeleton ships each file with its shape in place; `{braces}` mark a slot to fill or delete. None may survive into
the repository. An empty section reads as "covered", so delete it instead.

## `AGENTS.md` (shipped; fill the slots)

Repository map as bullets with real paths. Boundaries as rules whose breaking fails silently, each with the mechanism
that enforces it or the words "nothing enforces this". Safety naming the commands never run without a request. The
"How work is done here" section stays as shipped. With `CLAUDE.md` the pair stays under `instructionFileMaxBytes`.

## `.agents/harness/scopes.json`

```json
"commands": { "backend-build": { "operation": "build", "command": "<from CI or the manifest>", "workingDirectory": "." } },
"scopes": [ { "id": "{area}", "title": "{Area}", "kind": "{kind}", "paths": ["{source root}"], "entryFiles": ["{entry point}"], "docs": ["{doc that describes it}"], "verification": ["backend-build"] } ],
"derived": [ { "pathGlob": "{folder of modules}/*", "kind": "module", "titleFormat": "{name} module", "verification": ["backend-build"] } ],
"productPaths": "^(?!\\.agents/|\\.claude/|\\.codex/|\\.git/).+",
"protectedPaths": [ { "pattern": "(^|/)migrations/", "reason": "applied migrations are append-only" } ]
```

- Every `context` and `docs` file must exist; every `entryFiles` path must be an existing repo-relative file with
  forward slashes (1 to 5 per scope); every `verification` name must be a key in `commands`.
- Mark every slow command `"full": true`: a whole-solution build, a full test run, anything that needs Docker, a database or
  the network. The completion gate and `verify -Execute` skip those; `verify -Execute -Full` runs them. Leave the fast
  per-scope build, type-check or unit test unmarked, so the gate stays quick.
- `paths` are repo-relative and never nested unless the scopes are parent and child.
- Edges between scopes come from manifest readers where one covers the stack; .NET needs
  `"projectGraph": { "enabled": true, "csprojGlobs": ["src/**/*.csproj"] }` (table in
  `.claude/scripts/workflow/README.md`, "Dependency edges"). Every edge no reader finds is `dependsOn` on the
  importing scope. `workflow.ps1 edges -FromSource` lists candidates with a `path:line`; write the ones whose example
  holds, never one marked `[manifest]`. For other languages read a few files' imports per scope and say so.

## `modules/{name}.md` and `map/{area}/{name}.md` (`full` only)

Copy the folder's `_TEMPLATE.md`. Where a fact lives, one section per behaviour with rule, why and trap, a
not-true-yet table. Real traps, or the file is a directory listing. List each map in `map/README.md`.

## `.claude/rules/{area}.md` (optional)

For an area with conventions the code cannot show; loaded only when a matching file is touched.

```markdown
---
paths:
  - "{area}/**"
---
# {Area}
- {convention, with the file that shows it}
```
