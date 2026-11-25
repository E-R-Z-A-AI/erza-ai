# Development

How ERZA is built, how to run it while you change it, and how to test it.

## Run it for development

```powershell
npm run dev
```

This runs the bridge (restarting on change) and Vite with hot reload at `http://127.0.0.1:5173`.

## How the code is organised

The layout, the composition root, the rules the architecture test enforces and how to add a runtime, a screen or a setting are in the [Architecture overview](technical/architecture.md). The other pages in the **Technical** group of this guide cover each part in depth.

## The runtimes

| | Claude Code (Agent SDK) | Codex (app-server) |
|---|---|---|
| Starts in | the repository root, with project hooks and CLAUDE.md, plus your own user settings | the repository root, with AGENTS.md and your own Codex configuration |
| Approvals | tools your settings do not allow | commands outside the sandbox, file changes it asks about, MCP tool calls that need approval |
| Default | Ask before acting | Read-only sandbox |
| Hook activity | shown | not reported |
| Cancel / Continue | yes / yes | yes / yes |

Codex runs through `codex app-server`, because `codex exec` (and the Codex SDK built on it) cannot ask its caller for approval. The Codex CLI labels the app-server experimental. `ACC_CODEX_TRANSPORT=sdk` goes back to the SDK, without approvals.

## Tests

```powershell
npm run typecheck
npm test               # unit and integration: real workflow.ps1 against disposable repositories
npm run test:e2e       # browser tests in your installed Chrome
npm run test:runtime   # real Claude Code and Codex sessions; signed-in runtimes required, spends a few model calls
```

The integration and browser tests install the Agent Harness Kit built into ERZA (`vendor/agent-harness-kit`, or the checkout `ACC_TEST_KIT` names) into temporary repositories. Browser snapshot baselines exist for Windows.

## For kit developers

The Agent Harness Kit lives in `vendor/agent-harness-kit`, and that folder is its only source: edit it there like any
other code. The separate kit repository is retired. `VERSION` (`vX.Y.Z`, which the installers stamp into a project) and
`COMMITS` (the change list the **Kit** screen shows) are written by the release script, not by hand.

- To try a kit change on another copy, set `ACC_KIT_DIR` (and `ACC_TEST_KIT` for the tests) to it.
- To release: commit the kit changes, then `npm run kit-release -- minor` (or `major`, `patch`, or a version such as
  `2.1.0`; `--dry-run` to look first). It bumps `VERSION`, prepends the kit's commits since the last release to
  `COMMITS` and records the commit in `RELEASED_AT`. Commit the three files. `.gitattributes` keeps the kit's line endings LF.

## The guide

The pages in `docs/` are the user guide on GitHub and in the app's **Guide** screen. Keep them task-first and in plain words.

```powershell
node scripts/gen-config-doc.ts    # regenerate docs/configuration.md from config.ts
node scripts/check-links.ts       # every relative link and image in README*.md and docs/ resolves
```

`tests/unit/guide-docs.test.ts` checks the guide route refuses anything outside its list, that the configuration page lists every setting, and that no link is broken.
