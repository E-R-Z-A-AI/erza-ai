# specs/sources/ — the product requirements the specs come from

A PRD says what the product must do and why; a spec (`../README.md`) says how, for one capability. The PRD is kept
here word for word, so every spec line can be checked against the same text. Start from `_PRD-TEMPLATE.md`, saved as
`PRD-{short-name}.md`; a PRD written elsewhere is copied in unchanged.

Rules:

- **A PRD is not edited to match its specs.** A change of requirement is a new version of the file, and the specs that
  cite it change in the same commit.
- **Each spec line that carries a requirement ends with its source**: the PRD file and section heading.
- **What the PRD does not say is a question**, listed under the spec's deferred decisions, never a guess.
- **A decision in `../../decisions/` wins over a PRD.**

## Every PRD

| File | Product or capability | Version | Specs that cite it |
|---|---|---|---|
