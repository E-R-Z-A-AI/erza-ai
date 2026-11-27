# workflow.ps1 — scopes, impact, checks, tasks, drift, doctor

Turns what `.agents/` states in prose into commands that can fail:

- which checks a change needs, instead of building everything or guessing;
- a generated index that goes stale when the structure moves;
- every "nothing was checked" case is a named warning, never green.

```sh
sh .claude/scripts/workflow/workflow <command> [args]                 # picks the interpreter, as the hooks do
pwsh -NoProfile -File .claude/scripts/workflow/workflow.ps1 <command> [args]
```

`workflow.ps1` runs under PowerShell 7 or Windows PowerShell 5.1 (`platform/Portability.ps1` holds what differs).
Where no PowerShell exists, `workflow` runs `workflow.sh`, the bash port of `handoff show`, `commit-check` and
`commit-hook install` (and `tasks new`, and `tasks claim|release|claims` under `full`); every other command exits 3 naming PowerShell.

## Commands

| Command | What it answers |
|---|---|
| `help` | the list of commands (`help.txt`); works before anything is configured |
| `route <path\|scope-id...>` | who owns these paths (a scope id stands for its paths), their entry files, what to read first, which checks apply |
| `impact [-Base <ref>]` | the same for everything git reports as changed, plus every scope downstream and the docs each scope names |
| `verify [-Execute]` | the checks for the current change. `-Execute` runs them and records each as a `check` event. A run that executed no command says NOTHING RAN and exits 2, never 0. Success prints "Existing checks passed" |
| `handoff show [paths...] \| validate \| close <id>` | open streams in `.agents/handoff/`; shape and size; delete a finished stream |
| `tasks check [-Execute]` | every open `.agents/tasks/**/CONTRACT.md`: fields, `contract.json`, `needs` against `provides`, `writes` overlap, context size. Warns when every accept command is only build, lint or typecheck. `review` and `done` need a passing accept record. `-Execute` re-runs the accept commands of every `review` task and writes nothing: the CI step |
| `tasks new <S-xxx>/<T-xxx> "<title>"` | copies `_TEMPLATE` into a new task folder with ids, title and branch name filled in; refuses an id that exists. Also in the bash port |
| `tasks accept <S-xxx/T-xxx>` | runs the accept commands, writes `## Evidence` into `REPORT.md` with a fingerprint of the files under `writes`, sets `state: review`; fails while a doc in `updates_docs` is unchanged |
| `tasks claim\|release <S-xxx/T-xxx> [-Force]`, `tasks claims [-Json]` | `full` only (`core` refuses). A lease on a task for `claimLeaseMinutes`, shared by every worktree of the clone; the first claim of a `ready` task also runs its accept commands once and records `## Baseline` (`-SkipBaseline` skips) |
| `commit-check [-MessageFile f] [-Range a..b]` | the staged change and message: refuses a protected path or `.agents/decisions/` without an `Approved-by:` trailer, a change outside a task's `writes`, a task changing its own contract beyond `state`, and credentials or blocked literals (`git config hooks.blockedLiteralsFile`: one per line, matched case-insensitively; a line with `harness-allow-secret` is skipped). Warns when product code changed without a `Check:` line. `-Range` checks pushed commits: the CI step |
| `commit-hook install` | writes the clone's `commit-msg` hook to run `commit-check`; removes an earlier kit's `pre-commit` hook; refuses to replace a hook that is not the kit's and prints the line to add to it. In a linked worktree the hooks folder is the clone's, shared by every worktree (a tree without the kit exits at once and checks nothing), and the output says so; `-LocalHooks` points `core.hooksPath` at this worktree's own git dir instead, only when asked |
| `build-index` / `check-index` | regenerate `.agents/index.generated.json` (tracked or staged knowledge files only) / fail when it is stale |
| `doctor` | errors (broken) and warnings (unproven), listed below. The CI command |
| `report [path]` | one static HTML page: doctor, tasks with evidence state, handoff streams, last check, hook wiring. Written to `run.reportPath`; `-Json` prints the data |
| `inventory` | about 50 lines for `/harness-init`: source files per folder and extension, manifests and the stack each implies, CI run lines, test projects, nested repositories, size tier, recent fix/revert titles; lists are bounded by `inventoryListLength` |
| `edges [-FromSource]` | the scope edges in force (`dependsOn`, manifest readers); `-FromSource` suggests `A -> B (n refs, e.g. path:line)` from .NET `using` lines and JS/TS relative imports, marked `[manifest]`, `[dependsOn]` or `[not declared]` |
| `specs sync-index` | for specs the repository already had: adds the missing rows to `.agents/specs/README.md` and `SPEC-INDEX.md`, and a Status column to the README table, each marked `status: unknown - fill in`; rewrites nothing that exists. PowerShell only |
| `drift [-Since <date>]` | for each scope's `docs`, the commits under its paths since the doc last changed; and repository paths named in docs that no longer exist. Writes `.agents/proposals/inbox/drift-<date>.md`; edits no doc |
| `propose "<text>" [-Session id]` | writes one lesson (at most five lines) to `.agents/proposals/inbox/` |
| `skills check\|sync` | `.agents/skills/<name>/` is the one copy of each shared skill; `sync` mirrors it into `.claude/skills` and `.gemini/skills` (`skills.mirrors` in `scopes.json` changes the list; Codex reads `.agents/skills` itself); `check` and `doctor` fail when a mirror differs or is missing |
| `proposals [list\|accept\|reject <file>]` | lists the inbox, or moves a proposal to `accepted/` or `rejected/`; applying it to a doc is the owner's edit |
| `metrics baseline` | git-derived counts for the 14 days before install, written once |
| `metrics report [-Since <date>]` | a table and a Markdown summary of `.agents/metrics/events.jsonl` compared with the baseline |
| `metrics git [-Since <date>]` | the git-derived counts for a period |

`-Json` works on `route`, `impact`, `doctor` and `report`. `route -Json` is the pointer a tool consumes: `schema` (1), `scopes[]` (`id`, `title`, `kind`, `paths`, `entryFiles`, `docs`, `context`, `verification`, `protected`), `entryFiles` and `docs` (unions, in scope-id order), `context`, `unownedPaths`, `impactedScopes`, `verification`; new fields may be added, a field is never renamed under the same `schema`. `verify -Execute` runs the commands of directly changed
scopes and skips `optional` and `full` ones; `-IncludeDownstream`, `-IncludeTests` and `-Full` widen it.

## Configuration

| File | Owns |
|---|---|
| `.agents/harness/scopes.json` | `run` (timeout, output cap, `runsDirectory`, `reportPath`); `commands` (named commands with `operation`, `command`, `workingDirectory`, `optional`; `full: true` for the slow whole-project ones, run only by `verify -Execute -Full`; `hostOnly: true` for ones that need Docker or the host, skipped when `HARNESS_ISOLATED=1`); `scopes` (id, title, kind, paths, context, entryFiles, verification, dependsOn, parent, protected, `docs`); `derived` (one rule per folder of modules); `projectGraph`; `knowledge`; `productPaths` (regex for the files the completion gate watches); `protectedPaths` (`[{pattern, reason}]`) |
| `.agents/harness/context.json` | `handoffMaximumLines`, `handoffMaximumCharacters`, `handoffStaleDays`, `instructionFileMaxBytes` (32768: Codex's `project_doc_max_bytes`), `claimLeaseMinutes`, `metricsMaxBytes`, `inventoryListLength`, `charactersPerToken`, `maximumTokens` |
| environment | `HARNESS_AGENT`, `HARNESS_MODEL`, `HARNESS_SESSION`, `HARNESS_PARENT`: who is acting, set by the launcher; recorded in claims, accept evidence and check events |

A scope's `docs` lists the docs that describe its code: the drift report watches them and `impact` names them.
`knowledge.entryDocuments` defaults to `["AGENTS.md"]`. Module scopes come from the folders on disk and dependency
edges from the build's manifests, so a new module needs no config edit.

## Dependency edges

`impact` reaches downstream scopes through edges read off the build's manifests. Each reader runs when its manifests
are tracked; `projectGraph.off: ["js"]` turns one off.

| Reader | Reads | An edge where |
|---|---|---|
| `dotnet` | the `.csproj` files `projectGraph.csprojGlobs` names, once `projectGraph.enabled` | a `<ProjectReference>` |
| `js` | members from `pnpm-workspace.yaml` `packages:`, else root `package.json` `workspaces` | a member's dependencies name another member |
| `cargo` | every `Cargo.toml` with `[package]` | a dependency has `path =`, or `workspace = true` with a path at the root |
| `go` | every `go.mod`, and `go.work` | a required module is replaced by a local directory, or is another `go.work` member |
| `python` | every `pyproject.toml` with a name | a Poetry dependency has `path =`; a uv source has `path` or `workspace = true` |
| `dart` | every `pubspec.yaml` | a dependency has `path:`, or names a member of the same pub workspace |
| `tspaths` | every `tsconfig*.json` and `jsconfig*.json` with `compilerOptions.paths` (own, or inherited by a relative `extends`) or `references` | an alias or a project reference opens a folder another scope owns |

Maven and Gradle have no reader: a wrong edge is worse than none. For those, and for several scopes inside one
manifest, write `dependsOn` on the scope. `doctor` prints `Dependency edges:` with what each reader found.

## What `doctor` checks

Errors: duplicate or nested scope ids, owned paths that do not exist, unknown commands, a missing or stale index, a
malformed handoff entry, an instruction file over `instructionFileMaxBytes`, a harness hook not wired under its event,
a wired command naming a missing script, `disableAllHooks`, a `SKILL.md` that breaks the Agent Skills spec, a
malformed `scopes.json` (`productPaths`, `protectedPaths`, `docs`), and everything `tasks check` fails on.

Warnings: a scope with no verification command, a command no scope names, an unowned path, downstream impact not
computed, an edge no reader or `dependsOn` has, a `dependsOn` no import supports, a retired term stated as present,
a knowledge file over `knowledge.maxLines`, a dated heading in a map, a knowledge file unreachable from the entry
documents, a `review` task whose evidence has no fingerprint, a last check that ran no command, a clone without the
`commit-msg` hook, no CI file running `doctor`, `tasks check` and `commit-check`, a stale claim, a `CLAUDE.md` or
`GEMINI.md` that does not import `AGENTS.md`, an instruction file in a directory above the repository root, a path `AGENTS.md` or `CLAUDE.md` names in backticks that does not exist (with its line), a linked worktree whose commit hooks are the clone's shared ones.

## In CI

On any runner with PowerShell 7 and git; it needs no agent and trusts none:

```yaml
- uses: actions/checkout@v4
  with: { fetch-depth: 0 }
- run: pwsh .claude/scripts/workflow/workflow.ps1 doctor
- run: pwsh .claude/scripts/workflow/workflow.ps1 tasks check -Execute
- run: pwsh .claude/scripts/workflow/workflow.ps1 commit-check -Range origin/${{ github.base_ref || 'main' }}..HEAD
```

`doctor` does not run the repository's own build and test steps; add them beside it.

## Layout

| Folder | Responsibility |
|---|---|
| `scopes/` | `ScopeModel.ps1` loads and validates the model; `ProjectGraph.ps1` and `readers/` find edges; `SourceEdges.ps1` suggests them from imports |
| `inventory/Inventory.ps1` | the `inventory` text |
| `impact/` | `ImpactPlan.ps1`: changed paths to scopes, downstream closure, check plan, docs; `VerificationRunner.ps1` runs a plan |
| `checks/` | `CheckRunner.ps1` is the one runner every check goes through; `CompletionCheck.ps1` is the gate's decision |
| `metrics/` | `MetricsLog.ps1` is the append-only `.agents/metrics/events.jsonl`; `MetricsReport.ps1` the git counts, baseline and report; `TranscriptUsage.ps1` reads token usage at Stop |
| `index/KnowledgeIndex.ps1` | build the generated index, compute reachability |
| `doctor/` | `Doctor.ps1` aggregates and decides error or warning; `HookWiring.ps1`, `SkillSpec.ps1`, `InstructionSize.ps1` and the rest each own one check |
| `docs/DriftReport.ps1` | docs that fell behind their code |
| `specs/SpecIndex.ps1` | `specs sync-index` |
| `proposals/Proposals.ps1` | `propose` and `proposals` |
| `guards/` | `ProtectedPaths.ps1` and `EditFindings.ps1`: what `guard-edits` denies or asks about |
| `evidence/Fingerprint.ps1` | one digest over a set of files (git blob ids) |
| `report/` | `HarnessReport.ps1` and `template.html` render the page |
| `context/HandoffEntries.ps1` | one file per stream: show, validate, close |
| `tasks/` | `TaskContracts.ps1` parses, checks and accepts contracts; `TaskBaseline.ps1` runs the claim baseline |
| `coordination/` | `AgentIdentity.ps1` (the `HARNESS_*` contract), `SharedState.ps1`, `Lease.ps1` |
| `commit/` | `CommitGuard.ps1` is `commit-check`; `BlockedLiterals.ps1` reads the private literal list |
| `bash/` | the bash ports |
