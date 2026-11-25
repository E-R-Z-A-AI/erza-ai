---
name: harness-kit
description: Fill or repair a repository's agent harness, meaning AGENTS.md and .agents/harness/scopes.json (commands, scopes with verification, entry files, docs, product and protected paths), by extracting everything from that repository's own code, on any language or stack. Use when the user runs /harness-init or /harness-sync, or asks to set up agent docs, onboarding docs, or a CLAUDE.md system for a repo.
---

# Harness Kit

The harness is installed: hooks, `workflow.ps1`, the `.agents/` skeleton, the writing rules. Missing is what only this
repository can say: its map, its rules and its scopes. Extract them from the code in this session; recall nothing
from another project or from the stack's reputation. Read `.agents/HARNESS.md` once first, so that what you write
fits what runs.

## What you fill

| File | Job |
|---|---|
| `AGENTS.md` | The only always-loaded text (`CLAUDE.md` imports it): repository map, boundaries, safety. Facts the code cannot show |
| `.agents/harness/scopes.json` | `commands` (the CI commands), `scopes` (paths, `context`, `entryFiles`, `docs`, `verification`, `dependsOn`), `productPaths`, `protectedPaths` |
| `.agents/modules/`, `.agents/map/` | `full` profile only: extracted inventories and traps, where the repository has real bounded contexts |

Not yours to rewrite: `HARNESS.md`, `WRITING.md`, the folder READMEs, `_TEMPLATE.md` files, hooks and scripts.

## Rules for every line

1. **Extracted, not remembered.** Every path, command, version and rule traces to a file you read this session.
2. **One fact, one home.** If it belongs in two files, one links and the other owns.
3. **Say the why.** A rule names the incident or the mechanism that enforces it, or says "nothing enforces this".
4. **Mark what is not true yet** with ⚠ or ❌ instead of omitting it.
5. **Reachable or deleted.** `doctor` warns on a knowledge file no entry document reaches.

## Never

- Edit source code, tests or CI. This skill writes docs and config only.
- Edit another stream's file under `.agents/handoff/`.
- Leave a `{placeholder}` in a delivered file: fill it, or delete the section holding it.
- Invent structure the repository lacks: no `modules/` without bounded contexts, no rule nothing enforces, no command
  absent from every manifest and CI file.
- Write an analysis script, count files or grep imports: `inventory`, `edges -FromSource`, `route` and `doctor` are the
  analysis. What they cannot see, read and mark ⚠.
- Start a sub-agent: each re-reads its whole context on every call. One exception: a very large repository, one
  sub-agent per area's map after `inventory` has shown the areas, given only that area's lines.
- Report before `workflow.ps1 doctor` ends with zero errors.

## Phase 0 — Mode

`AGENTS.md` still contains `{` placeholders: init mode, continue. Otherwise sync mode: follow "Sync mode" in
`references/verification.md` instead of Phases 3 to 5. A dirty tree is fine.

## Phase 1 — Orient (read-only)

Run `workflow.ps1 inventory` and read it whole, then open the manifests and CI files it names
(`references/stack-detection.md`). Establish what the product is, the stack and pinned versions, how it is built, run,
tested and linted (CI is the truth, the README the claim), what runs at startup and what it needs. A doc claim the
code contradicts earns a ⚠.

## Phase 2 — Find the seams

1. **Where is the seam?** The depth at which folder names stop being technical and become domain nouns. That is the
   scope boundary and the `derived` rule. Names that never become domain nouns mean a layered repository: say so.
2. **What is protected?** What nearly everything imports, and files that must not change without the owner: a scope
   with `protected: true`, a `protectedPaths` row (applied migrations, generated folders, lockfiles), a line in
   `AGENTS.md`.
3. **Where does a new thing get registered?** More than one place is a boundary rule.
4. **What fails silently?** Missed registrations, absent filters, unawaited work, missing env, unapplied migrations.
5. **What are the real checks?** The exact CI commands, in order. These become `commands`; the slow ones (whole-solution build or tests, integration tests needing Docker, a database or the network) get `"full": true`.
6. **What has already bitten?** The inventory's fix/revert titles are the one history search; open a commit only
   when its title names a trap. Add `WARNING|HACK|FIXME|gotcha|do not` comments. These become `AGENTS.md` boundaries.

## Phase 3 — Write

Follow `references/file-shapes.md`, in this order, because each constrains the next:

```
AGENTS.md -> scopes.json (commands, scopes, derived, productPaths, protectedPaths) -> docs per scope -> modules/ and map/ (full only)
```

- `entryFiles`: 1 to 5 existing files per scope (entry point, main types, composition root).
- `docs`: the docs that describe the scope's code, so `impact` lists them and `drift` watches them. Only files that
  exist; a scope with no doc has none.
- `productPaths`: the regex of files the completion gate watches. Narrow the default only when a folder (generated
  output, vendored code) must not demand a check.
- With two or more scopes (on .NET, enable `projectGraph` first), `git add` and run `workflow.ps1 edges -FromSource`.
  Open the example of each `[not declared]` edge and write `dependsOn` on the importing scope where it holds. A
  `downstream impact is not computed` warning is yours to fix.

Write by `.agents/WRITING.md`: rows, not prose; every claim carries its path.

## Phase 4 — Enforcement

Follow `references/enforcement.md`: `commands` are the real CI commands, every `verification` names one (slow whole-solution or integration commands carry `"full": true`), and
`protectedPaths` covers what must not change unapproved.

## Phase 5 — Verify and report

`git add` the new files, run `workflow.ps1 build-index` and `workflow.ps1 doctor`. Fix every error and every warning
that is yours. Then `references/verification.md` sections A to C.

Report: file, lines, what it covers; the `doctor` summary and `Dependency edges:` lines; every `dependsOn` edge you
wrote by hand with the import or build file it came from; every ⚠ or ❌ you left and why; what you could not
determine.
