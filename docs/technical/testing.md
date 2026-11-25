# Testing

The tests are in four suites, plus helpers and a few opt-in measurements. This page says what each suite covers, how to run it, how the helpers isolate a test from the machine, and what to add when you change something. The commands are in `package.json`.

| Suite | Folder | Command | Runner | Needs |
|---|---|---|---|---|
| Unit | `tests/unit` | `npm test` | Vitest (`vitest.config.ts`) | Node only |
| Integration | `tests/integration` | `npm test` | Vitest (`vitest.config.ts`) | Git and PowerShell (`pwsh`), for the kit tests |
| End to end | `tests/e2e` | `npm run test:e2e` | Playwright (`playwright.config.ts`) | An installed Chrome (`ACC_E2E_BROWSER_CHANNEL` changes the channel) and a free port |
| Runtime | `tests/runtime` | `npm run test:runtime` | Vitest (`vitest.runtime.config.ts`) | Signed-in Claude Code and Codex; spends model calls |

`npm run typecheck` is separate: `tsc -p` for `server`, `web`, `cli` and `mcp-server`.

## Unit tests

`tests/unit` holds tests of single modules and small groups of them, without starting the bridge. Server logic (risk tiers, command danger, schedules, skill routing, passages, project resolution and so on) is imported straight from `server/src`. Web logic is tested the same way, as plain functions imported from `web/src` (`tests/unit/web-shared.test.ts`, `tests/unit/screens-ui.test.ts`); the unit suite has no browser and renders no components.

Three of these guard the shape of the project:

| File | Guards |
|---|---|
| `tests/unit/architecture.test.ts` | The import rules between features, shared code and the composition root (see [Architecture overview](architecture.md)). |
| `tests/unit/guide-docs.test.ts` | The guide route and its page list, that every screen has a page, that `docs/configuration.md` matches its generator, and that no relative link or heading anchor in the README or `docs/` is broken. |
| `tests/unit/boundaries.test.ts` | That data from outside is checked where it enters: it imports `parseReport`, `parseSessionRecord` and `ProjectRegistry` and feeds them bad input. |

## Integration tests

`tests/integration` builds the real application in process, over a temporary data folder, and calls it through its HTTP routes. It does not start a network server: `tests/support/app.ts` `makeApp` calls `createServices` and `createApp` exactly as `server/src/main.ts` does, and sends requests with `app.request`.

```
makeApp(env?, providers?, dataDir?)
  isolatedEnv(dataDir)      temp data folder and settings that point away from this machine
  loadConfig(env)
  new Store(dataDir) + token
  createServices(...) -> createApp({ ...services, token, toolchain: fake })
  request(path, init)       sends Host and x-acc-token like a page would
  json(path, init)          request + parsed body
```

What they exercise is real where it matters: the kit tests install the bundled kit into disposable git repositories and run its `workflow.ps1` through PowerShell; the isolation and restore tests run git; knowledge tests build SQLite indexes. What is replaced is whatever would reach a model or a paid service:

- Runtimes are replaced by `scriptedProvider` (`tests/support/providers.ts`), a `ProviderAdapter` driven by a function that receives the same `TurnContext` a real turn gets.
- The Codex app-server and ACP adapters are tested against stand-in programs speaking their protocols over stdio: `tests/support/fake-app-server.mjs` and `tests/support/fake-acp-agent.mjs`. The prompt picks the script (approvals, interruption, a hanging turn).
- MCP behaviour is tested against `tests/support/mcp-server.mjs`, a small stdio (or HTTP) MCP server with one harmless tool.
- Model services are replaced by `FakeEmbeddings`, `FakeChat`, `ScriptedChat`, `FakeOcr` and `FakeTranscriber` in `tests/support/model-fakes.ts`.
- The documents feature's own clients are not the gateway's, so `tests/integration/documents.test.ts` starts a local HTTP server that stands in for Ollama's `/api/embed` (a word-hash vector) and points `ACC_DOCUMENTS_EMBED_URL` at it, with the cross-encoder off. Its Markdown and text files need no Docling.
- ccusage is replaced by a small script the test writes, and the Claude session folder by files it creates (`tests/integration/kit-numbers.test.ts`); the kit's metrics and drift commands run for real, in a repository with the bundled kit installed.

Test files are named for the feature they cover (`sessions.test.ts`, `knowledge-search.test.ts`, `schedules.test.ts` and so on). A few cover whole-bridge behaviour: `bridge.test.ts`, `remote-guard.test.ts`, `lifecycle.test.ts`, `update.test.ts`, `cli.test.ts` and the scale tests `scale.test.ts` and `knowledge-scale.test.ts`.

### Helpers in `tests/support`

| File | Provides |
|---|---|
| `app.ts` | `makeApp`, `isolatedEnv`, `waitFor`. `isolatedEnv` points `ACC_CLAUDE_PATH` and `ACC_USER_CLAUDE_MD` at a missing folder, so a test never changes the person's Claude CLI setup or `CLAUDE.md`, and `ACC_COST_CLI`, `ACC_CLAUDE_PROJECTS_DIR` and `ACC_CODEX_SESSIONS_DIR` at missing paths, so no cost is read from the machine's own sessions. |
| `fixture.ts` | `tempDir`, `git`, `kit`, and repository builders: `plainRepo`, `harnessRepo` (kit installed and committed), `richRepo`, `contract`, `handoff`, `setScopes`, `harnessRecords`, `removeTree`. `KIT` is the kit folder under test. |
| `cleanup.ts` | A Vitest setup file (listed in `vitest.config.ts`) that removes every folder made by `tempDir` after each test file. |
| `providers.ts`, `model-fakes.ts` | Fake runtimes and fake model services, above. |
| `library.ts` | `writeSkill`, `writeClaudeConfig`, `stdioFixture` and `httpFixture` for skills and MCP servers. |
| `knowledge.ts` | `searchApi`, builders for `docx`, `xlsx`, `pptx` and zip files, `generateCorpus`. |
| `dashboard-history.ts`, `reading-history.ts`, `seed-dashboard.ts` | Generated session and audit history for the Dashboard and the field trial. |

## End-to-end tests

`playwright.config.ts` builds the web app (`vite build`) and starts the real bridge (`node server/src/main.ts`) on `ACC_E2E_PORT` (4527 when unset), then drives it in Chrome with one worker. The specs in `tests/e2e` are named for what they drive: agents, app, artifacts, chat, dashboard, harness, inbox, memory, packs, personal, personal-space, resilience, restore, session-search, skill-sets and ux.

Isolation is set in the config's `webServer.env`, and `tests/e2e/global-setup.ts` prepares the fixtures:

- One data folder per run, under `.acc-test/` in the repository (git-ignored): `ACC_DATA_DIR` is `.acc-test/e2e-data-<run id>`, and earlier runs' folders are removed.
- The runtimes are pointed at paths that do not exist (`ACC_CLAUDE_PATH`, `ACC_CODEX_PATH`), so a session fails the way it would on a machine without them and no test spends money.
- Skills, the plugin manifest and the Claude configuration come from a small library written by the global setup (`ACC_SKILL_ROOTS`, `ACC_PLUGIN_MANIFEST`, `ACC_CLAUDE_CONFIG`), so screens look the same on every machine. Codex MCP discovery, local model discovery and the MCP registry URL are switched off or pointed at nothing.
- No cost is read from this machine: `ACC_COST_CLI`, `ACC_CLAUDE_PROJECTS_DIR` and `ACC_CODEX_SESSIONS_DIR` name files that do not exist. The document index cannot reach an embedding server (`ACC_DOCUMENTS_EMBED_URL` is a closed port) and the cross-encoder is off (`ACC_DOCUMENTS_RERANK` is `0`), so nothing is downloaded.
- `ACC_SERVICES` and every model adapter are set to empty, so the checkout's own `.env` cannot start services or reach models.
- Fixture repositories are created under `.acc-test/` rather than the temporary folder, because the kit's doctor warns about instruction files in any folder above a repository and a home folder may hold one; `TEMP` is redirected there for the run.

Screenshot baselines are in `tests/e2e/app.spec.ts-snapshots` and exist for Windows only.

## Runtime tests

`tests/runtime` runs real Claude Code and Codex through the bridge, in disposable repositories, and checks things a fake cannot: that a session starts at the repository root with the project instructions and hooks, that an unallowed tool asks first even when the user default bypasses permissions, that continue and cancel work, and that a skill enabled for the project or an MCP connection reaches the session (the proof is a word the agent can only know by reading the skill file or calling the tool). `ACC_TEST_CLAUDE_MODEL` overrides the cheap Claude model the tests choose. These tests build their config from the real process environment (with a temporary data folder), so they use the Claude Code and Codex sign-ins of the person who runs them.

## Measurements that are not part of the pass or fail

Some files measure quality rather than assert behaviour. They are skipped unless their input is present.

| File | Opt-in |
|---|---|
| `tests/integration/embeddings-eval.test.ts` | `ACC_EVAL_EMBEDDINGS=1` and a live embeddings service (`ACC_MODEL_EMBEDDINGS_*`). |
| `tests/integration/router-eval.test.ts` | `ACC_EVAL_ROUTER=1` and a live Ollama. |
| `tests/integration/knowledge-eval.test.ts` | A tuning set found through `ACC_EVAL_TUNING`, beside the repository by default; without it the measurement is skipped. |
| `tests/support/context-bench.ts` | Run by hand with `node`; not part of Vitest. It reads repositories and indexes into a temporary data folder. |
| `tests/support/documents-bench.ts` | Run by hand with `node tests/support/documents-bench.ts`; compares the knowledge search with the document index (words, meaning, hybrid, with and without the cross-encoder) on a question set, and with `--answers` has the configured chat model answer them. The set (`--set`) and the corpus (`--corpus`) are the owner's own documents and live in the data folder under `evaluations/`, not in the repository, so only aggregate numbers are printed. It needs Docling and Ollama running. Results are in [Documents benchmark](../documents-benchmark.md). |
| `tests/support/drafts-live.ts` | Run by hand with `node tests/support/drafts-live.ts`; the doc-draft path with the real chat model from ERZA's settings, on a fixture repository in a temporary folder: a `kit-drift` job drafts a change, the Inbox offers it, approval writes it and names who approved, a doc edited since is not overwritten, and a failed write leaves the doc as it was. |

The results behind the guide's benchmark pages are described in [Context benchmark](../context-benchmark.md) and [Skill routing benchmark](../skill-routing-benchmark.md).

## Rules for a test

- Use a temporary data folder, never the real one. `makeApp` and `tempDir` do this; a test that builds its own `Store` passes `tempDir(...)`.
- Start from `isolatedEnv` when you build a config: it points skills, plugins, the Claude configuration, Codex discovery and the MCP registry at places that do not exist, turns ERZA's own tools off, and turns off local model discovery and automatic indexing. Add what the test needs on top.
- Use a port that is not the live app's: the app tests use `4599` in `isolatedEnv` (they never listen), and e2e uses `ACC_E2E_PORT`.
- Do not depend on the real home folder. Runtimes and kits are reached through `ACC_*` paths a test sets; `isolatedEnv` already points `ACC_CLAUDE_PATH` and `ACC_USER_CLAUDE_MD` at a missing folder, and tests of the user-level harness (`tests/integration/user-harness.test.ts`) point `ACC_USER_CLAUDE_MD`, `ACC_CLAUDE_CONFIG` and `ACC_CLAUDE_PATH` at temporary files and a stand-in CLI.
- The setup file `tests/support/setup-guards.ts` installs `real-home-guard.ts` for every unit and integration test file: any write, rename, copy, mkdir or delete under `~/.claude`, `~/.claude.json`, `~/.codex`, `~/AgentWorkspace` or ERZA's real data folder throws, naming the path and pointing at `isolatedEnv`. A bench that must touch the real machine sets `ACC_TEST_ALLOW_REAL_HOME=1`.
- Files run one at a time (`fileParallelism: false`), so a test may use shared ports and fixtures, but must remove what it created. Register a folder you make with `tempDir` or remove it in `afterAll` with `removeTree`.
- Add a fake or scripted adapter, not a real service, to cover a new runtime or model path; add a real runtime test only for what a fake cannot prove.
- Wait for a condition with `waitFor`, not with a fixed sleep.
- A change to a screen needs a guide page (`docs/screens/`) and a `GUIDE_PAGES` entry, or `tests/unit/guide-docs.test.ts` fails; a new setting needs `node scripts/gen-config-doc.ts`.
