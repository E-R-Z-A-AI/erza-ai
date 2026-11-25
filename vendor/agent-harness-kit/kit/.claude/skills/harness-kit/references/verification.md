# Verification

Run this before reporting. Fix what it finds. A harness shipped with a dead path is worse than none, because the
next session trusts it.

## A. Mechanical — `workflow.ps1 doctor` after `git add` and `build-index`

Zero errors, and every warning read. Warnings that are yours to fix: an unreachable knowledge file, a scope with no
verification command while CI has one, a command no scope names, a dated heading, a file over the size limit,
`downstream impact is not computed` (write the `dependsOn` edges), a project owned by no scope. Warnings that are
honest and stay: a scope whose changes truly have no check (say so in the report).

Also: `handoff validate` and `tasks check` pass; no `{` left in any file you wrote
(`git grep -n '{' -- .agents AGENTS.md` and read the hits).

## B. Substantive — is it worth reading

1. **Could this have been written without reading this repository?** If `AGENTS.md` fits any project in the
   ecosystem, it carries no information. Delete the generic lines and go back to Phase 2.
2. **Does every boundary rule name its failure?** "Follow the module boundary" is a slogan. "A module referencing
   another's runtime project compiles and breaks at load; enforced by `ArchitectureTests`" is a rule.
3. **Is every command proven?** Each traces to a manifest or CI file, or is marked ⚠.
4. **Is the seam real?** Invented bounded contexts mislead every future session. A layered repository may say so.

## C. Adversarial — try to make your own scopes fail

Take three recent commits (`git log -n 20 --name-only`). Walk each through `workflow.ps1 route <its paths>`: does a
scope own them, do the entry files and docs hold what that change needed, does the check named cover it? A scope that
fails this walk would have failed a real session. Fix it now.

---

# Sync mode

Reached when `AGENTS.md` carries no placeholders. You are repairing drift, not regenerating: an overwrite destroys
hand-written knowledge that no code contains, which is the part worth keeping.

1. Edit only your own handoff stream, never another's.
2. Re-run Phase 1 and diff it against what the files claim: commands, versions, paths, scope list, `entryFiles`.
   Every mismatch is a finding.
3. Run `workflow.ps1 drift` and read `.agents/proposals/inbox/drift-<date>.md`: the docs that fell behind their
   scope's code, and paths they name that no longer exist.
4. Re-derive from the code: scopes and `derived` rules, `entryFiles`, each scope's `docs`, `productPaths`,
   `protectedPaths`, `commands` against CI, every hand-kept `dependsOn` edge against today's imports (add the new,
   drop the gone, never one a manifest reader now finds). Then `build-index`.
5. Classify each stale doc before touching it. Code moved, doc stale: propose the corrected sentence, never an
   appended dated section (`WRITING.md` rule 3). Doc describes something gone: propose a banner or removal. Code
   exists, no doc covers it: name where it belongs. Doc and code disagree about intent: mark ⚠, state both readings,
   ask. Doc edits are proposals to the owner; `workflow propose` is where a lesson goes.
6. Preserve human edits: a trap, a decision, a warning stays unless the code proves it wrong. Never edit `decisions/`.
7. Run section A, then report: what changed, what you propose, what you left alone.
