# WRITING — how a knowledge file is written so a person can read it

Read this before creating or extending any file under `.agents/`. The templates (`_TEMPLATE.md` in each folder)
give the shape; this file gives the rules the shape cannot enforce. A task's `updates_docs` and the drift report say *which* file to update;
this says *how*.

## Why this exists

Module maps turn into changelogs: a `## Feature (date)` section appended after each piece of work, until a reader
who wants "how does X work" has to replay every dated section in order and reconcile them, and half the file
describes deleted code. The cause is one habit: appending beside the sentence that is now wrong instead of
changing it.

## The ten rules

1. **One file, one question.** The first two lines say what the file answers and when to open it. A second
   question is a second file or a row in an existing one.
2. **Headings are topics, never dates.** `## Publish` not `## Publishing changes (2026-10-30)`. A date goes in the
   sentence it qualifies: "refused without a contact route (since 2026-11-04)". `doctor` warns on a dated heading
   in `modules/`, `map/` and the top-level files.
3. **Change the sentence that became wrong; do not append a new section beside it.** The file describes the system
   as it is. History goes to a short `## History` table at the end (date · what
   changed · commit), never into the body.
4. **One fact per bullet, two lines at most.** A bullet that needs a third line is two facts or a paragraph. Lines
   wrap at about 120 characters.
5. **Shape follows content.** An inventory is a table. A rule is one sentence plus its why. A procedure is numbered
   steps. A trap is `**Trap:**` plus one sentence. A paragraph that lists is a table in disguise.
6. **Rule, why, trap, in that order.** "`xmin` travels with every save. A 409 means someone else saved. **Trap:**
   swallowing it turns a conflict into silent data loss."
7. **Code names, not paraphrases.** `PublishCommandHandler`, `Store:PreviewMinutes`, `features/editor/` in
   backticks, with the path once at first mention. Never "the publish handler" when the class has a name.
8. **No conversation words.** "now", "we decided", "as discussed", "this session", "the user asked" leave no meaning
   for the next reader. Write the fact and, if the decision matters, link `decisions/`.
9. **Mark what is not true yet, and what stopped being true.** ❌/⚠ in a table beats an omission. A fact that no
   longer holds gets a banner at the top; it is never deleted and never left standing as
   present (`doctor` names retired terms).
10. **Size is a signal.** A module map past 300 lines, or any knowledge file past `knowledge.maxLines`, is answering
    several questions: split it by question, or move dated detail to a `## History` table.

## Writing a rule

A rule (in `AGENTS.md`, a map, a skill, a hook message) is a cost every reader pays, so it earns its place:

1. **It names its reason**: the incident that produced it, or the mechanism that enforces it (`doctor`, a hook, a
   test). A rule with neither says "nothing enforces this".
2. **It survives the deletion test**: say what would go wrong without it. If nothing, do not write it.
3. **It has no vague exception.** "Unless appropriate", "where reasonable" and "usually" hand the decision back to
   the reader; name the exact case that is exempt, or leave the rule without one.
4. **It lives in one layer.** Adding it to one layer (`AGENTS.md`, a map, a hook, a check) removes its copies from the
   others; the rest link to it.

## Language and tone

- One language per file. Engineering maps, specs, decisions and the harness: English. Owner-facing records: the
  owner's language. Code names stay as written in code.
- Plain words over vocabulary. "refuses" not "rejects the request with a non-success status".
- No praise, no hedging, no narration of effort. A result is stated with the command that produced it.
- The owner's words are quoted verbatim when they are the ruling, then stated once in the file's language.

## Before and after

Before (how a module map grows):
```
## Deduplication fixes (2026-10-01)
We fixed the issue where leads were duplicated. Now the system checks the phone first and then
the email, as discussed. This was done in the session on Oct 1.
## Deduplication follow-up (2026-10-03)
The check now also normalises Arabic digits.
```

After:
```
## Deduplication
A new lead matches an existing one by phone first, then email (`LeadMatcher.Find`); digits are normalised
across Arabic and Latin forms before comparing. **Trap:** a lead with neither phone nor email is never
merged, by design (`decisions/…`).
```

## Where the shape is enforced

| What | Enforced by |
|---|---|
| Dated headings in maps | `doctor` warning (`knowledge.noDatedHeadingsUnder`) |
| File size | `doctor` warning (`knowledge.maxLines`) |
| Retired facts stated as present | `doctor` warning (`knowledge.retiredTerms`) |
| Reachability, index coverage, handoff shape, contract fields | `doctor`, `handoff validate`, `tasks check` |
| Rules for rules (the section above) | you, and the reviewer: nothing measures them |
| Everything else above | you, at the moment you write; the templates make the right shape the default |
