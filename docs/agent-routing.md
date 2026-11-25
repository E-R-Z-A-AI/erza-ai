# Choosing the agent: the picker and Auto

The composer has two controls: **who does the work** (the agent) and **how much it may do without asking** (the permission mode). The agent list opens with **Auto**, then every agent grouped as your subscriptions, models on this computer, services you added and programs, each with its state in words. This page says how Auto decides, why it decides that way, and what was measured on the owner's machine on 2026-11-11.

## What Auto does

1. It reads the kind of work from words in the request (`ACC_AUTO_WORDS_*`, English and Arabic), or from the kind of work chosen under Options. The kind only decides whether a local model may take the request.
2. It walks your order (`ACC_AUTO_ORDER`, default `claude,codex,local`) and takes the first agent that can take the request now. It skips an agent that is at its usage limit, not signed in or cannot run here, and says why, with the time a limit ends when the runtime or the last session named it.
3. A local model is taken only when you let Auto use local models (`ACC_AUTO_LOCAL`, off by default), for the kinds you allowed (`ACC_AUTO_LOCAL_KINDS`, default `question`), for a request shorter than `ACC_AUTO_LOCAL_MAX_CHARS`, and only one that passed its tool test on a server that reports enough context (`ACC_AGENT_LOCAL_MIN_CONTEXT`).
4. It shows **Auto: _agent_ because _reason_** under the controls before you send, with the agents it skipped. A message waits until the pick shown is the pick for exactly that text. You can choose another agent at any time; the session records what Auto picked, why, and whether you overrode it, and so does Activity.

## Domain and where to start

Under the Auto line you also see the **domain** of the request (code, documents, research, data, personal, operations, marketing) and a short **starting point**: skills of the project whose name or description match the request, the knowledge sources that fit the domain (project card, search index, documents, memory) and the entry files from the project card. Each item has a reason. It only suggests: nothing is opened, loaded or restricted, and you decide what to use.

The domain is read from the words of the request, the one with the most words wins, and a tie goes to the one listed first. With no matching word a software project reads as code and any other project gets no domain. The domains, their words (English and Arabic), their kinds of work and their knowledge sources are data in `server/src/features/routing/taxonomy.json` (`ACC_TAXONOMY_FILE`). To add a domain or words, write `taxonomy.json` in the data folder (`ACC_TAXONOMY_USER_FILE`) in the same shape: a domain with the same id replaces the shipped one, a new id adds one; a broken file is skipped. `ACC_POINTER_MAX_ITEMS` caps the skills and the entry files named, `ACC_POINTER_MIN_WORD_LENGTH` ignores short words when matching skills.

Not built yet: giving a session only the MCP servers the starting point names.

Auto never chooses the permission mode, never makes a paid call to decide, and learns nothing. Its rules are in `server/src/features/routing/`, its lists and thresholds in `server/src/shared/config.ts`.

Every finished turn also adds one line to the task log (`task-log.jsonl` in the data folder, `ACC_TASK_LOG`): agent, profile, model, mode, whether it ran unattended, the Auto pick and override, how the turn ended, its time, cost and tokens (left empty, never zero, when the runtime did not report them) and how many approvals were asked, allowed, denied and settled by ERZA. Nothing reads it yet; it is the record later routing, escalation and cost reports will be measured from, so it starts filling now. A plan run (see Plan first in the Sessions screen) adds one more line with `kind: "plan"`, its outcome, steps, tries and summed cost, so a later comparison with solo runs of the same tasks is possible.

## Why rules and not a learned router

- A router that switches silently leaves you not knowing which model answered, and can override a choice you made. Auto shows its pick and reason before you send, and never overrides your choice.
- The signal that matters with one person's subscriptions is availability: is the agent signed in, under its limit and able to run here. Rules read that exactly. A learned router would add a paid or slow call per message and nothing to check its answer against.
- The rules are short, listed in settings and testable, so a pick can always be explained in words.

**Not done:** a learned or LLM-based router; hiding the pick until after the turn; letting Auto choose the permission mode (a bypass must always be your own act); putting allowed local models ahead of the order (it made the order setting mean nothing; put `local` first instead).

## Local models: measured here

Machine: RTX 4060 Laptop (8 GB), 32 GB RAM, Ollama 0.40.16, Codex CLI 0.166.0. A second Ollama ran on another port on the same model folder with `OLLAMA_CONTEXT_LENGTH=32768`; the main Ollama was not changed. Tasks: "Read config.json and tell me which port it sets" and "change the port to 8080 and leave everything else as it is" on a three-line file.

**Why it could not work before:**

| Obstacle | Evidence | Now |
|---|---|---|
| Ollama gives a model 4,096 tokens of context by default on this card | `/api/ps` reports `context_length: 4096`; Codex's first request is about 4,800 tokens and is refused | The tool test records the context; a model below 32k is listed as **Cannot run here** with the Ollama setting that fixes it |
| The person's own Codex home | Every request was 93,000 to 112,000 tokens (MCP servers, skills, plugins in `~/.codex`), over any context this card holds | Local-model sessions run on a Codex home of their own (`ACC_AGENT_LOCAL_CODEX_HOME`, in the data folder) |
| The app-server refused the profile's provider | "This chat uses erza_profile, but your current provider is openai" on every turn | The provider is also passed to the app-server process as `-c` flags |

**Per-request size** with a clean Codex home, over 168 requests: 4.8k tokens at the start of a turn, 10.6k median, 17.9k at the 90th percentile, 21.7k at most. Hence a 32k minimum.

**Results** (first output / total; "warm" means the model was already loaded):

| Model | Read the port | One-line edit |
|---|---|---|
| qwen3.5 4B (q4_K_M) | correct ×4; through ERZA 2.5 s / 5.2 s warm | exact once (ERZA, 9.3 s / 19.2 s); rewrote as UTF-16 once; collapsed to one line once; right but CRLF ending once |
| qwen3.5-abliterated 9B | correct ×2; through ERZA 22 s / 25 s with load | exact twice (ERZA, 34.5 s / 70 s); lost newlines once; broke the JSON once |
| gemma-4-abliterated E4B | correct ×1 (42 s) | right but CRLF endings once; UTF-16 once; unchanged while claiming success once |
| gemma-4-abliterated 12B | correct ×1 (34 s) | unchanged after 13.6 min (the model spilled to the CPU) |

Earlier the same day, all 11 tool-capable models passed ERZA's tool test, yet qwen2.5 1.5B failed two small real tasks: the tool test proves a model can call a tool, not that it can do the work, and the picker says so.

**Conclusion:** with a 32k context and its own Codex home, a 4B to 9B local model answers questions about files reliably and quickly enough; it does not edit reliably (3 of 12 exact). So Auto may give local models questions only, and only when you allow it. You can still pick a local model yourself for anything.

**What you have to do** for local models to show as ready: in the Ollama app, Settings, set Context length to 32k (or `OLLAMA_CONTEXT_LENGTH=32768` for `ollama serve`), then choose the model in the picker and run its test. ERZA cannot set this: Ollama's OpenAI-shaped API has no context setting, and ERZA does not change another program's settings. A larger context takes more GPU memory; 9B and larger models then share the card with whatever else is loaded.

Not measured: summaries, longer tasks, models other than the four above, Ollama with the app's own settings at 32k, and LM Studio or llama.cpp servers (they do not report context, so Auto never picks their models).

With `ACC_MCP_NARROWING=1` (the default) Auto also suggests which of the project's enabled MCP servers the request names, matching their names and tool descriptions against the words of the request and the domain; ERZA's own server always stays. The composer pre-selects that suggestion under **Options** and shows why; tick or untick to change it, and from then on your pick stands. A session started with a list gets only those servers. With no match, or when every server matches, nothing is suggested and every enabled server is offered as before.

## Work routing: the model and the effort, not only the agent

Routing (`ACC_ROUTING_MODE`, on by default; `off` is the kill switch, also per entry point with `ACC_ROUTING_ENTRY_POINTS` and per project in its policy) picks the agent profile, the model and the effort for each piece of work and shows the pick, the reason, the estimate and the skipped candidates before anything runs. It never picks a permission mode, never crosses a consent or a project's allowed models, never raises a cap, and a pick by you or by a definition (a card's assignee, a schedule, a node) always wins.

- **Read, tier, pick.** The work is read as a kind, a size and critical or not. The shipped table (`server/src/features/routing/policy/defaults.json`) gives a tier per kind and size; hard rules raise the floor for critical changes, secrets, production, money and deletion, work that must pass a check, unattended writing, code review, and a retry after a quality problem. Tiers are `light`, `standard`, `strong` and `frontier`; every model's tier is a field in the model catalog, so any provider works with no code change (Models, Routing).
- **The top tier is a click.** A pick above `ACC_ROUTING_ASK_ABOVE_TIER` needs your click and never runs unattended.
- **Edit it.** Settings holds the work table, the rules, the tiers and a test box. A project or persona may only make quality rules stricter; loosening a shipped rule is a Settings change with a confirm and an audit row.
- **Measure it.** Every start leaves a stamp (what was picked, what ran, the reason codes, the estimate) and the task log gains `failureKind`, so a start failure is told from failed work. `GET /api/routing/report` and the Routing section on Models show cost per accepted result (with your review hour, `ACC_ROUTING_PERSON_USD_PER_HOUR`), first pass, rework, work failures, below-floor starts and the saving at most.
- **Retry stronger.** After failed work, `POST /api/routing/escalate` proposes the next tier; a start failure, a usage limit or a budget stop is never escalated.

Not built: a learned router, the Decisions model, `expected-cost` ordering from measured rework, automatic retries, and a per-project daily cap.
