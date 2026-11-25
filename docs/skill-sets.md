# Skill sets

Some jobs need several skills in a sensible order. This page says what the runtimes do with several skills, what an installed library allows, what ERZA does, and what it chose not to do.

## How the runtimes treat several skills at once

- Claude Agent SDK 0.3.322 (`sdk.d.ts`, `Options.skills`): the list is "a context filter, not a sandbox". Unlisted skills are hidden and the listed ones are offered to the model. Nothing gives the list order a meaning, and nothing enforces an order.
- Claude Code documentation: skills are model-invoked; "the `description` helps Claude decide when to load the skill automatically." Typed `/a /b` stacking works only at the terminal: "Through the Agent SDK or `claude -p`, Claude Code loads only the first skill."
- Codex and ACP runtimes get the chosen skills named in the request with their files (`server/src/features/sessions/skills.ts`). The order is whatever the text says.

So no runtime orders skills. The only lever is the text of the first turn, and the only check is what the session's tool calls show afterwards.

## Why order matters

- A long chain of skills in one context can skip its later steps.
- Skills with contradictory guidance can clash, and the constraints of one skill can leak into another's step.

## Measured on the installed library (229 skills: 160 user, 69 plugin)

- 0 declare an order in frontmatter (no stage, phase, requires, before or after keys).
- 49 have a sentence naming another installed skill next to an ordering word. Read by hand, 27 are real order statements, all inside their own family (pm-\*, figma-\*, accesslint, seo-\*, hyperframes): 12 prerequisites, 15 "next stage" suggestions.
- Kind of work, read from the name (or the description's first sentence): 103 get one stage, 126 get none.

## What ERZA does

- **Order** (`server/src/features/skills/sets/order.ts`), deterministic, strongest first: a sentence in a member's own text that orders it against another member (quoted as the reason); then the kind of work, in `ACC_SKILL_SET_STAGE_ORDER`; otherwise the skill keeps the place the person gave it, and the reason says exactly that. A statement that would make a loop is left out.
- **The person's order wins.** ERZA proposes once, when the set forms. A moved step reads "Placed here by you", with ERZA's proposal beside it.
- **Possible clashes** (`conflicts.ts`): two skills whose names and first lines overlap ("May do the same step"), and a never-line in one against a do-line in the other about the same words ("Rules that may clash"). Both quote one line from each skill and say ERZA cannot tell; nothing is dropped or changed.
- **The first turn** names every step in order with how to open its skill: by name with the Skill tool where the runtime has a native allowlist, by file path otherwise. Each step ends with what to hand on. The steps go in the first turn only; later turns rely on the context, as a loaded skill stays there.
- **Saved sets** per project (`skill-sets.json` in the data folder), up to `ACC_SKILL_SET_LIMIT`, names up to `ACC_SKILL_SET_NAME_CHARS`, unique ignoring case. A set keeps a skill that has since gone; using it leaves that skill out and says so.
- **Afterwards** the session's details show each step as Opened, Skipped or Not opened yet, from the same open detection the record uses (`skillOpenedAt` in `contracts/api.ts`), which also counts Claude's own Skill tool. Before that fix, every natively opened Claude skill was recorded as not opened.

Only a set the person picks becomes steps; the project default and the suggestions stay a plain list, so nobody's sessions change without a choice.

## Rejected

- **A model choosing the order.** No signal to check it against for 126 of 229 skills, and an order nobody can trace fails "never show a reason ERZA cannot back".
- **Calling rules a conflict.** A keyword polarity check flagged 451 library pairs, most of them two skills agreeing in different words. A local qwen3.5 4b judge answered "contradict" on all 16 labelled cases (4 true); a second local model did no better. So the check asks, and never asserts.
- **A sub-agent per step**, a possible fix for skipped steps. It needs a runtime that runs sub-agents; the step view already shows when a step was skipped.
- **Ordering by frontmatter.** No installed skill declares one.
