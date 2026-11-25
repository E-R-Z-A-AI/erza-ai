# {Module}

<!-- Shape for a module index. Copy to modules/{name}.md, fill, delete every comment. Rules: WRITING.md —
     topics not dates as headings, change the wrong sentence instead of appending a section, history goes to
     a `## History` table at the end, split past 300 lines. -->

One line: what business capability this owns, and the spec that binds it.

## Where a fact lives

| Fact | Home |
|---|---|
| {e.g. design tokens, env, product direction} | `{path}` |
| entities, slices, lifecycle, traps | this file |

- Runtime: `{the module's folders}`
- Contracts: `{its public surface: the one folder or package other modules may reference}`
- Entities: `{types under Domain/}`, one clause each on what makes it non-obvious

## Slices

`{slice}` · `{slice}` · `{slice}` — {where the endpoints or entry points are listed}

## {Behaviour the reader needs} 

<!-- One section per topic (Publish, Lifecycle, Pricing, Preview…). Each bullet: rule, why, trap. Dates inline:
     "(since 2026-11-04)". -->

## Watch out

- {What breaks elsewhere when this changes}
- {Which other modules' events it consumes or produces}
- {Any deviation from the standard shape, and why it is deliberate}

## Open

- {What is not built or not verified, with the handoff stream or contract that owns it}

## Registering (new modules only)

{Every place a new module must be registered, counted: the DI container, the route table, the module list, the
migration index. A registration forgotten in one of them usually fails silently.}

Then name it in the scope's `docs` in `.agents/harness/scopes.json` and link it from `AGENTS.md`, or nothing reaches it.
