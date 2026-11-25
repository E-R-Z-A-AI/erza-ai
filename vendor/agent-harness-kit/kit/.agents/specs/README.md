# specs/ — intent, numbered

A spec translates "what and why" into "how exactly" for one capability: the decision, the contract, the external
facts with their verification date, the data model, the events, the acceptance criteria, the deferred decisions.
It does not decide on its own; on a contradiction the decision record wins and the spec is corrected in the same
change. Start from `_TEMPLATE.md`, numbered `NN-{name}.md`.
The product requirements a spec comes from are kept word for word in [`sources/`](sources/README.md) (`PRD-{name}.md`).

> Read [`SPEC-INDEX.md`](SPEC-INDEX.md) first: it classifies every spec by phase and by what is actually built.
> `doctor` requires a row for every numbered spec in both this file and the index.
> `workflow specs sync-index` adds the missing rows (and a Status column here) for specs a repository already had.

## Reading conventions

MUST — breaking it fails the build or the review · SHOULD — departing from it needs a line in the spec's deferred
decisions · MAY — an open option · ⚠ gap — the spec assumes it and the repository does not have it today.

## Every spec

| # | File | Covers | Status |
|---|---|---|---|
