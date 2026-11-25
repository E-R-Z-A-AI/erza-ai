# Contributing to ERZA

Thank you for helping. Issues, ideas and pull requests are all welcome.

## Before you start

- For a bug, open an issue with the steps to reproduce it.
- For a feature, open an issue first so the idea can be discussed before you write code.
- For a security problem, follow [SECURITY.md](SECURITY.md) instead of opening an issue.

## Set up

You need Windows 11, Node.js 22.18 or newer, PowerShell and Git (see [docs/prerequisites.md](docs/prerequisites.md)).

```powershell
npm install
npm run setup
npm run dev        # the bridge and the web app with hot reload, at http://127.0.0.1:5173
```

## Make a change

- Keep a pull request small and about one thing.
- Code is organised by feature (`server/src/features/<feature>`, `web/src/features/<feature>`). Keep a change inside the feature it belongs to, and shared code truly shared. The [architecture overview](docs/technical/architecture.md) lists the rules the architecture test enforces.
- Settings go through the configuration layer (`server/src/shared/config`), never as values written into the code. Run `node scripts/gen-config-doc.ts` after adding one.
- Comments explain why, not what.
- Never weaken a security guard to make something pass. If a guard is in the way, open an issue.
- Update the user guide in `docs/` when behaviour changes. `node scripts/check-links.ts` checks the links.

## Test

```powershell
npm run typecheck
npm test -- tests/unit     # fast unit tests
npm test                   # unit and integration tests
npm run test:e2e           # browser tests (Windows)
```

Add or update tests with your change. CI runs the type check and the unit tests on Windows and Ubuntu for every pull request.

## Commit messages

One plain sentence that says what changed and why it matters.

## Licence

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
