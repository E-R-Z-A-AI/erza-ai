# MAP — where everything is

The map answers **"where is X, and what connects to it."** It never repeats `modules/{name}.md` (per-scope depth).
It is the wide view, split by **area**; each file is an inventory extracted from the code, written by `WRITING.md`
from `_TEMPLATE.md`.

> Read this file → follow **one** row → stop. Never read the whole map.

## Every file

| File | Answers |
|---|---|
| `_TEMPLATE.md` | the shape of a map file |

<!-- /harness-init adds one row per map file it writes (Large tier): map/backend/api.md, map/frontend/routes.md,
     map/platform/cicd.md … Each is named by its scope's `docs` in scopes.json, so the weekly drift report watches it. Delete this comment. -->

**Do not guess which file to update.** `workflow.ps1 route <path>` names it; so does the hook when you edit.
