# Stack detection — manifests to facts

Detect by **file on disk**, never by vibe. A repo can hold several of these at once; a monorepo
usually does. Detect all of them, then decide the primary surface from where the entry points and the
CI gates are.

## 1. Manifest → ecosystem → commands

| Manifest present | Ecosystem | Where the commands come from |
|---|---|---|
| `package.json` | Node / TS / any JS framework | the `scripts` block — read it, never assume `npm test` exists |
| `pnpm-workspace.yaml`, `turbo.json`, `nx.json`, `lerna.json`, `package.json#workspaces` | JS monorepo | root scripts + each package's scripts; the task graph gives the real order |
| `*.sln`, `*.slnx`, `*.csproj`, `*.fsproj`, `Directory.Build.props` | .NET | `dotnet build/test` on the solution; `global.json` pins the SDK |
| `pyproject.toml` | Python (poetry/uv/hatch/pdm) | `[project.scripts]`, `[tool.poetry.scripts]`, `[tool.hatch.envs.*.scripts]` |
| `requirements*.txt`, `setup.py`, `tox.ini`, `noxfile.py` | Python (classic) | `tox.ini` envlist, `noxfile.py` sessions, `Makefile` |
| `go.mod` | Go | `go build ./...`, `go test ./...`; the `Makefile` usually holds the real target |
| `Cargo.toml` | Rust | `cargo build/test/clippy`; `[workspace].members` for a monorepo |
| `pom.xml` | Java (Maven) | `mvn verify`; sub-projects in `<modules>` |
| `build.gradle(.kts)`, `settings.gradle(.kts)` | Java / Kotlin (Gradle) | `./gradlew build`; `settings.gradle` lists the included projects |
| `Gemfile`, `*.gemspec` | Ruby | `Rakefile` tasks, `bin/*` |
| `composer.json` | PHP | the `scripts` block |
| `mix.exs` | Elixir | `mix` aliases declared in `mix.exs` |
| `pubspec.yaml` | Dart / Flutter | `flutter test`, `dart analyze` |
| `Package.swift`, `*.xcodeproj`, `*.xcworkspace` | Swift / iOS | `swift build/test`, `xcodebuild` schemes |
| `CMakeLists.txt`, `meson.build`, `Makefile` | C / C++ | the targets in the file itself |
| `*.tf`, `*.bicep`, `Chart.yaml`, `kustomization.yaml` | Infra | `plan` / `validate` / `lint`, usually only in CI |
| `Dockerfile`, `docker-compose*.yml` | Containerized | compose services **are** the runtime dependency list |

**Version pins** come from `global.json`, `.nvmrc` / `.node-version` / `engines`, the `go.mod` first
line, `rust-toolchain.toml`, `.python-version` / `requires-python`, `.ruby-version`, the pubspec SDK
constraint. Write the pinned version, not the newest one you happen to know.

## 2. CI is the truth about gates

Read, in this order of authority:

`.github/workflows/*.yml` · `.gitlab-ci.yml` · `azure-pipelines.yml` · `Jenkinsfile` ·
`.circleci/config.yml` · `bitbucket-pipelines.yml` · `.buildkite/` · `Taskfile.yml` · `Makefile` ·
`justfile` · `.husky/`, `lefthook.yml`, `.pre-commit-config.yaml` (what must pass before a commit lands)

CI gives you three things the README will not: the exact command, the exact order, and the external
services a test run needs. Note also whether jobs are **path-scoped**: if backend and frontend have
separate workflows, each scope gets its own `verification`.

## 3. Where source lives

Likely roots: `src/` · `app/` · `apps/` · `lib/` · `packages/` · `services/` · `cmd/` · `internal/` ·
`pkg/` · `modules/` · `components/` · `clients/` · the repo root itself.

**Exclude from every count and every map:** `node_modules`, `vendor`, `dist`, `build`, `out`, `bin`,
`obj`, `target`, `.next`, `.nuxt`, `.venv`, `__pycache__`, `coverage`, `*.generated.*`, `*.g.cs`,
`*.designer.cs`, migration snapshots, lockfiles, minified bundles.

## 4. Signals worth finding early

| Signal | Found in | Why it matters |
|---|---|---|
| **Warnings-as-errors** | `TreatWarningsAsErrors`, `-Werror`, `strict: true`, eslint `--max-warnings 0` | Changes what a passing check means; belongs in `AGENTS.md` |
| **Architecture / boundary tests** | NetArchTest, ArchUnit, `dependency-cruiser`, `import-linter`, eslint `no-restricted-imports` | Each is a boundary rule already written down — transcribe it, do not restate it loosely |
| **Codegen** | `*.g.*`, `openapi*.yaml` + a generator script, protobuf, source generators | Hand-editing generated output is a classic silent trap; a candidate for `protectedPaths` |
| **Env contract** | `.env.example`, `appsettings*.json`, `config/*.yml`, chart `values.yaml` | A missing var fails at runtime, never at build time |
| **Migrations** | `migrations/`, `alembic/`, `prisma/migrations`, `db/migrate`, EF `Migrations/` | Applied migrations are usually append-only; a candidate for `protectedPaths` |
| **Feature flags** | a flags module, LaunchDarkly / Unleash client | Explains code paths that look dead and are not |
| **Monorepo task graph** | `turbo.json`, `nx.json`, `Taskfile`, gradle `settings` | The real build order, which no README states correctly |

## 5. Client surfaces

If the repo ships a UI, record additionally: the router (file-based vs table), the data layer
(TanStack Query / RTK / SWR / server components), the styling system, the component library, **how
config reaches the browser** (build-time `VITE_*`/`NEXT_PUBLIC_*` vs a runtime `config.json` — a real
trap either way), and the E2E runner. Those facts prevent most wrong-shaped frontend changes.

## 6. When detection fails

If no manifest is recognizable, say so plainly and fall back to: entry points found by searching for a
`main` function, the `Dockerfile` `CMD`, and whatever CI executes. Write what you found marked
`⚠ not confirmed` rather than a plausible guess. A guessed build command is the fastest way to make the
entire system distrusted.
