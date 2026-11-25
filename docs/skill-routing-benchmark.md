# Skill routing benchmark: routing, graph, intent

Two rounds. Round 1 compared the strategies; round 2 widened the intent candidates after round 1 failed the gate on candidate
recall. The current defaults come from round 2.

# Round 1

Date: 2026-11-11. Catalog: a 228-skill snapshot of the real library. Chat model for intent: `qwen2.5:7b` on local Ollama
(a ~4B model, `qwen3.5:4b-q4_K_M`, was tried on the tuning set only). Harness: `node tests/support/skill-eval.ts … --graph`
and `node tests/support/skill-eval-intent.ts <catalog> <scenarios>` with `ACC_MODEL_CHAT_*` set.

## The strategies

- **routing**: today's ranking (BM25 + Arabic glossary, optional embeddings) and its cutoffs.
- **graph**: routing, then the top pick's strongest *linked* skill is added: a skill its SKILL.md names (`/name`, `` `name` ``,
  "the name skill", a link to its folder) or declares in `metadata`. Families (same source, shared name prefix) are in the graph
  but too weak to be added (`ACC_SKILL_GRAPH_MIN_WEIGHT=1`). A skill named by more than 4 others is a family entry point, not a
  missing dependency, and is skipped (`ACC_SKILL_GRAPH_HUB_LIMIT`). Nothing is added to an empty pick.
- **intent**: the composer gets the graph answer at once; a refine call then sends the top 15 candidates (ranking before
  cutoffs + graph companions, with "works with" links) to the chat model, which answers `{needed, skills, reason}`.
  *rerank* takes only the model's skills; *keep words* (shipped) keeps the words-only picks beside them when it says a skill
  is needed, and returns none when it says none. Any timeout, bad reply or missing model keeps the words-only answer.

## Tuning set (40 scenarios, used to choose settings)

| arm | subset recall | subset covered | subset none-acc | subset extras | full recall | full none-acc | full extras | full avg chosen |
|---|---|---|---|---|---|---|---|---|
| routing | 89% | 89% | 95% | 0.38 | 79% | 57% | 2.05 | 2.6 |
| graph | 89% | 89% | 95% | 0.38 | 84% | 57% | 2.23 | 2.8 |
| intent rerank | 84% | 83% | 95% | 0.05 | 68% | 86% | 0.28 | 0.7 |
| intent+graph rerank | 84% | 83% | 95% | 0.05 | 84% | 86% | 0.28 | 0.8 |
| **intent+graph keep words** | 89% | 89% | 95% | 0.30 | 89% | 86% | 1.68 | 2.3 |

Graph variants tried: adding referenced-by links or families, more seeds or companions all added extras with no further
recall. With `qwen3.5:4b` intent+graph keep words scored the same recall and 81% full none-accuracy.

## Fresh held-out set (30 scenarios, run once after the commit that froze every setting)

| arm | subset recall | subset none-acc | subset extras | subset pass | full recall | full none-acc | full extras | full pass |
|---|---|---|---|---|---|---|---|---|
| routing | 81% | 80% | 0.37 | 70% | 75% | 53% | 1.70 | 27% |
| graph | 81% | 80% | 0.37 | 70% | 75% | 53% | 1.90 | 27% |
| intent rerank | 81% | 93% | 0.07 | 83% | 81% | 93% | 0.03 | 87% |
| intent+graph rerank | 81% | 87% | 0.13 | 80% | 81% | 87% | 0.10 | 83% |
| **intent+graph keep words** | 81% | 87% | 0.33 | 70% | 81% | 87% | 1.40 | 43% |

By language (held-out, shipped arm, subset): Arabic recall 67%, English 100%, mixed 75%; none-accuracy 100%, 60%, 100%.
Distractors chosen (subset): routing 6, shipped arm 4. Warm latency of the refine call: p50 0.8–1.0 s, p95 1.0–1.4 s;
loading the 7B model cold took 3.6–9.5 s (excluded from the warm numbers; the composer never waits for it).

## Round 1 decision

- **Gate (recall ≥ 90% and none-accuracy not below routing): no arm passes.** Every arm keeps 81% of required skills on the
  held-out set, 9 points short; the misses are mostly Arabic tasks whose skill never reaches the candidate list, which no
  reranker can fix. So skills stay **suggestions only**; nothing narrows a session automatically.
- **Default strategy: `intent`** (graph companions + chat refine, keeping the words-only picks). It is the only arm never
  worse than routing on recall *and* none-accuracy on both sets, and it removes most false "you need a skill" answers
  (held-out full catalog none-accuracy 53% → 87%). Without a chat model it behaves exactly like `graph`, which equals
  routing on the held-out set. `routing` and `graph` stay available (`ACC_SKILL_ROUTER_STRATEGY`, or `strategy` per request).
- Pure rerank looked better on the held-out set (fewer extras, 93% none-accuracy) but lost recall on the tuning set. Switching
  to it now would be choosing on the held-out numbers, so it is not the default; `ACC_SKILL_INTENT_KEEP_WORDS=0` turns it on.
- The graph alone did not help on the held-out set; at ~230 skills that matches the paper's finding that gains appear at
  catalogs of 500+.

## Round 1 limits

- 40 tuning and 30 held-out scenarios: one scenario moves recall by 3–5 points.
- The tuning numbers are not held-out numbers; settings were chosen on them. The earlier held-out set was not read or used
  here (it had already been spent twice); this fresh set has now been spent once.
- The catalog snapshot holds no SKILL.md bodies, so links come from the real library on disk, matched by name.
- With a hosted chat model, each refine is a metered call (cached for 10 minutes per task and candidate list).

# Round 2: wider candidates (2026-11-11)

Round 1 failed because the required skill never reached the 15 candidates for most Arabic tasks, so round 2 changed
candidate generation only; the rerank prompt and rules are unchanged. Candidates are now the words-only picks, then in turn:
words top 15 before cutoffs, words on a one-call English restatement of tasks not all in Latin script (top 10), the skills
closest in meaning with no threshold (top 5, `qwen3-embedding:0.6b` with an `Instruct: … Query:` prefix), up to 25, plus
graph companions. "Candidate recall" is how many required skills are among the candidates: the ceiling for any reranker.

## Tuning set (settings chosen here)

Meaning top-K tried at 3, 5 and 10. Project subset: candidate recall 95% at 3 and 5 (English 83%), 100% at 10; none-accuracy
of the rerank was 81%, 90% and 86% (routing 95%), so 5 was kept. The restatement added no candidate recall on the tuning set
(its Arabic tasks were already at 100%) and costs a second call; it was kept because round 1 failed on Arabic tasks.

| arm (K=5, keep words on) | subset recall | subset none-acc | full recall | full none-acc |
|---|---|---|---|---|
| routing | 89% | 95% | 79% | 57% |
| intent, words + meaning + restatement | 95% | 90% | 89% | 95% |

## Third held-out set (40 scenarios, 26 needing skills; run once after the commit that froze the settings)

| arm | candidate recall (subset) | subset recall | subset none-acc | subset extras | full candidate recall | full recall | full none-acc |
|---|---|---|---|---|---|---|---|
| routing | – | 58% | 71% | 0.63 | – | 52% | 50% |
| graph | – | 58% | 71% | 0.68 | – | 52% | 50% |
| intent, words (round 1), keep | 58% | 58% | 100% | 0.53 | 58% | 58% | 100% |
| intent, words + restatement, keep | 84% | 84% | 100% | 0.55 | 84% | 81% | 100% |
| intent, words + meaning, keep | 94% | 94% | 100% | 0.57 | 84% | 84% | 93% |
| intent, words + meaning, rerank only | 94% | 90% | 100% | 0.10 | 84% | 81% | 93% |
| **intent, words + meaning + restatement, keep (shipped)** | 94% | **94%** | **100%** | 0.60 | 90% | 84% | 93% |

Candidate recall by language (shipped arm): subset Arabic 85%, English 100%, mixed 100%; full catalog Arabic 77%, English
100%, mixed 100%. Routing on Arabic tasks: 8% (subset), 0% (full). Warm latency of the refine path: rerank only p50 0.9 s /
p95 1.2 s; with the restatement p50 1.7 s / p95 2.3 s (restatement alone p50 0.95 s); 7B cold load 4.2 s.

## Round 2 decision

- **Gate passed on the project view** (the enabled skills a session picks from): the shipped arm keeps 94% of required skills
  (gate 90%) with 100% none-accuracy (routing 71%). So `ACC_SKILL_NARROW=auto` is the default: when the chat model and
  meaning search both answered, the picker pre-selects only the suggested skills (one click for "Use all enabled"), and
  sessions started without a picker get only them; otherwise, or with `suggest`, every enabled skill as before.
- **Not passed on the full catalog** (library-wide suggestions): 84% recall, candidate recall 90%; Arabic candidate recall
  77% is the remaining gap. Library-wide suggestions stay suggestions.
- Narrowing needs embeddings: without them the candidates are words + restatement, which reached 84% on the project view,
  below the gate, so `narrow` stays off and every enabled skill is offered.
- The default strategy stays `intent`.

## Round 2 limits

- One held-out run of 40 scenarios: one required skill is about 3 points.
- Keep words adds about 0.5 extra suggestions per task on the project view; rerank only had fewer extras but 90% recall,
  exactly at the gate, so it was not chosen.
- Held-out sets 1 and 2 were not reopened. Set 3 is now spent.

# Project stack (2026-11-11)

Library-wide suggestions on a .NET repository offered Flutter and Dart test skills for "…with tests", because nothing knew the
repository had no Dart in it. ERZA now derives what a project is made of from its file index (manifests such as `*.csproj`,
`package.json`, `pubspec.yaml`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `pom.xml`, `Gemfile`, `composer.json`, or at least
`ACC_SKILL_STACK_MIN_FILES` source files), and what a skill is for from its name, tags and the first sentence of its
description (one table, `server/src/features/skills/stack.ts`; 194 of 229 skills in the real library are general). A skill
for an ecosystem the project has none of keeps `ACC_SKILL_STACK_ABSENT_FACTOR` (0.4) of its score and says why; one for an
ecosystem it uses gains `ACC_SKILL_STACK_PRESENT_BOOST` (0.15). The cutoff is taken before this, so a demoted skill moves down,
not out. A project with no code, and skills the person enabled, are never demoted.

The tuning scenarios carry no project, so the rule cannot act there. Measured before and after on the tuning set (228-skill
snapshot, same harness): every deterministic line (routing, graph, candidate recall) is identical; the shipped arm is
identical (project subset recall 95%, none-accuracy 95%; full catalog 89%, 81%). The one changed line is a non-shipped
chat arm moving by one scenario between runs of the same model.

# Self-renewing held-out set (from session history)

The three hand-written sets are spent; each new round needed a new one. `tests/support/skill-eval-sessions.ts` builds
cases from ERZA's own sessions instead, so each new week is a fresh held-out set no setting has seen.

- **Source.** `<data>/sessions/*.json`, read from a **copy** of ERZA's data folder passed by path (the tool refuses the live
  folder). Nothing else in the data folder is read.
- **Task.** The first prompt of the first turn (`--cut "<text>"` drops a boilerplate tail). Prompts that are slash commands
  (`/harness-init`) name their skill themselves and are left out.
- **Skills used.** ERZA records the skills a session was *given* (`capabilities.skills`, with the path) and every tool call.
  A skill counts as used when a tool call opened its `SKILL.md` (the same `skillOpenedAt` the Sessions screen uses) or
  Claude's own `Skill` tool was called with its name (a plugin's `plugin:folder` reduced to the folder). Used skills are
  `required`; skills given but never opened are `acceptable`; a session that was given skills and opened none is a `none`
  case. A session given no skills that opened none has no signal and is left out. Cases whose required skills are not in the
  catalog are dropped and counted.
- **Weeks.** Sessions are grouped by ISO week of their start; the newest week is the fresh held-out set. The metrics are
  skill-eval's (`evaluate`: recall, fully covered, extras, none-accuracy, pass), printed for the project subset and the full catalog.
  `--write scenarios.json` saves the cases in `skill-eval.ts`'s format.
- **Run.** `node tests/support/skill-eval-sessions.ts --data <copy> --catalog <catalog.json> [--week 2026-W46] [--cut "…"]`.

Limits. "Opened" is what the agent did, not what the task needed: it under-counts skills the agent should have used and
never opened, and runtimes without tool events (no `hookEvents`) cannot show it at all. ERZA does not record what the
router *recommended* in the composer or whether the person took, dropped or added to it, so a recommendation the person
rejected cannot be told from one never shown. The smallest recording change: store the recommended skill ids and scores
beside `capabilities.skills` when a session starts (for example `capabilities.recommended`); then `required` can come from
what the person kept or added and the router's misses from what they dropped. That change is in server code and is not made here.
The sessions in the first copy (26, one week, one trial project with a single restricted skill) hold no session where an agent
opened a skill outside a slash command, so they yield 18 `none` cases and no `required` ones; the tool runs end to end but its
recall numbers need more varied history.
