# Evaluation set v2 (English first)

The questions and the corpus are private and live only in ERZA's data folder, under `evaluations/` (default
`%LOCALAPPDATA%\agent-command-center\evaluations\`): `questions-v2.jsonl` and the `documents-corpus/` folder. Never copy them
into the repository. This folder holds only the guide and a synthetic template (`questions-v2.template.jsonl`, an
invented lighthouse corpus; copy it to `questions-v2.jsonl` and replace every row).

## Row format

One JSON object per line: `id`, `lang` (`en`; `ar` only for the repair layer), `layer`, `q`, `evidence`, `answer`,
`split`, `author`, and `paraphrasedBy` for paraphrases.

`evidence` is a list of `{ file, page?, passage? }`; `file` is relative to the corpus folder. Add `passage` (the exact
sentence that answers) wherever you can: it feeds the token-overlap number. A multi-hop question needs every listed
item to be found ("complete-evidence recall").

`split` is `dev` or `test`, decided by a hash of `id`, about half each. The validator tells you the right value for
each id, and refuses a file where it differs. Choose ids first; do not move a question between splits after tuning starts
(the split is frozen before any tuning).

## Layers and counts (English target 200-300, half held out)

| Layer | Suggested | How to write it |
| --- | --- | --- |
| literal | 70 | Ask with the document's own words. One evidence item. |
| paraphrased | 70 | Same facts, different words. Have a model from a different family than the one being tested rewrite a literal question, then review it; fill `paraphrasedBy`. |
| multi-hop | 40 | The answer needs two documents (at least two evidence items). |
| unanswerable | 50 | Looks on topic but the corpus does not answer it, or the question rests on a false premise. `evidence: []`, `answer: null`. |
| broken-before-repair | 20 | A small Arabic slice only for the existing Arabic repair check. |

Write the answer in a sentence you could grade against. Spread questions over many documents: intervals are resampled
by document, so many questions on one document give less certainty than they seem to.

## Commands

```
node tests/support/eval-v2-validate.ts            # schema, ids, split, evidence files, coverage table
node tests/support/eval-v2-bench.ts --split dev   # one record per sample and arm; refuses an invalid file
node tests/support/eval-v2-report.ts records.jsonl [--compare "armA,armB"]
```

Use `--set`, `--corpus` and `--out` to point elsewhere. Run `--split test` once, after the settings are chosen on dev.
The bench runs the arms of `documents-bench.ts` (see `docs/documents-benchmark.md`).

## What is reported

Per arm, layer and split: recall@k and complete-evidence recall@k with Wilson 95% intervals, MRR with an interval
resampled by document, and mean token overlap between question and evidence (paraphrases should score lower than
literal ones). Two arms, or two runs of one arm, are compared question by question with McNemar's exact test. Every
record carries the commit; a table cell that mixes commits is refused. Unanswerable questions are not scored by
retrieval. Answer verdicts (`correct`, `partial`, `wrong`, `indeterminate`, `judge-error`) are reported when records
carry them; the last two are shown separately and never counted as wrong. Grading itself is not automated here.
