# NN — {spec name}

<!-- Writing rules: WRITING.md (topics not dates as headings, one fact per bullet, code names, no conversation words).
<!-- Template for a new spec. Copy, fill in, delete every comment. A new spec is created only when
     the architecture document adds a new capability or domain — a spec translates "what and why"
     into "how exactly", and does not decide on its own.
     On any contradiction: the document wins, and the spec is corrected in the same PR.

     Source: the PRD this spec comes from is specs/sources/PRD-{name}.md; each requirement line ends with its PRD section.

     Delivery is not complete without three lines outside this file:
       1. A row in the specs/README.md index (number, file, "covers", status).
       2. A link from AGENTS.md or specs/README.md: a file nothing links to is a dead file.
       3. The scope's `docs` in scopes.json, if the spec describes code a scope owns.

     The conventions are binding (specs/README.md §Reading conventions):
       MUST — breaking it fails the build or the review · SHOULD — departing from it needs a line in
       "Deferred decisions" below · MAY — an open option · ⚠ gap — the document assumes it and it
       does not exist in the repo today. -->

## 1. The decision

<!-- The architectural decision that governs this domain, and the "live evidence" line for why it is
     required, if there is one. -->

## 2. The contract

<!-- The interface / schema / signatures — the machine-checkable part. Real code, not description. -->

## 3. External facts that govern the design (verified {year})

<!-- Platform limits, legal limits, provider pricing — every fact with its source and verification
     date. Anything not checked against a live source is marked as such. -->

## 4. Data model

<!-- Entities, tables and indexes, and the data rules that outrank any convenience. -->

## 5. Events published and consumed

<!-- If any — and every event here is added to the event catalogue in the same change. -->

## 6. Acceptance criteria

<!-- Checkable: "test X passes", not "works well". Every numeric threshold is either derived from a
     real constraint or explicitly marked "to be calibrated". -->

## 7. Deferred decisions

<!-- Every departure from SHOULD is recorded here in one line: the deferred decision, why it was
     deferred, and what would settle it. A decision that gets settled moves to .agents/decisions/. -->
