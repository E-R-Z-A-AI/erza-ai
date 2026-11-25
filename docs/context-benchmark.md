# Context benchmark: routing or graph

The question: when an agent asks the Knowledge index for the files a task touches, does widening the ranked
search along code imports and links (the **graph** strategy) find more of them than the ranked search alone
(**routing**)? Measured on 2026-11-11 with `tests/support/context-bench.ts`; free, local, deterministic apart from
latency. Only aggregate numbers are kept here.

## Method

- **Ground truth from history.** For each of the last 400 non-merge commits that changes 1 to 8 still-tracked files
  and has a real subject (15+ characters, 3+ words, not wip/merge/revert/bump/release), the question is the subject
  plus body (trailers removed), and the answer is the changed files that ERZA indexes.
- **Corpus.** The tracked files at HEAD, copied to a temp folder and indexed by ERZA's own indexing path
  (`KnowledgeSearch`, `KnowledgeMap`) into a temp data folder. The working tree is not indexed: one repository holds
  about 2 GB of untracked logs and data that no commit touches.
- **Split.** Commits sorted by date; the older half tunes, the newer half is held out. Expansion parameters and the
  fast-path threshold are tuned once on the pooled tuning cases of all repositories, each case counting once.
- **Budget.** 20 results per question for every arm; recall@k = share of a commit's files in the first k distinct files.
- **Repositories.** ERZA (this repository, TypeScript), the Agent Harness Kit (Markdown and PowerShell), and one
  private local .NET repository carrying the kit (C#, TypeScript, Python; 8,876 indexed files).

Arms: **A** routing, words only. **A2** routing with local embeddings (Ollama, `qwen3-embedding:0.6b`, 1024
dimensions, the README's `Instruct: …\nQuery: ` prefix). **B** graph expansion on top of A or A2. **+F** fast path
on. **K** kit routing: query words matched against the generated index's scopes (id, owned paths, context file),
then the best scope's files and those of the scopes it depends on.

## Honest mode (the default of `context-bench.ts` from 2026-11-12)

The method above is **head mode** (`--mode head`), kept for comparison. It flatters retrieval in three ways, and
honest mode removes each:

- **The index is the parent.** Each question is asked of the repository as it stood at the commit's parent. One scratch
  clone (`git clone --shared`, so the source repository is only read) is moved from parent to parent in date order with
  `git checkout --force --detach`; git rewrites only the files that differ, and ERZA's incremental sync (`reindex`)
  reads only those. A commit that only adds files has nothing to find in its parent and is left out; the answer is the
  changed files that already existed and are indexed there (a file the commit deletes counts).
- **File names are stripped from the question.** Every changed path, its basename and its extensionless path are removed
  from the subject and body, together with anything that looks like a path or a file name (`dir/x.ext`, `name.ts`, `README.md`).
  Bare stems (`config` in "the config layer") stay: they are words, not names. A case with fewer than 3 words left is dropped.
- **The top of the list is what costs.** Besides recall@3, 5, 10, 20 and MRR, the run reports **chars to the first right
  file**: the sizes of the files ranked above and including the first right one, what an agent reading top-down reads
  (median and p90 over all cases). When no right file is in the 20, the agent read all 20, so that sum is a lower bound
  and the share of such cases is printed as `missed`. Snippet size (`chars`) is unchanged.
- **A hit is not recall.** `hit@1`, `hit@3` and `hit@10` are the share of cases with at least one right file in the
  first k. Recall counts every changed file, so a commit of five files can never reach 1.0 at three.
- **The floor** (`--floor`). Each case is also asked the question of the commit half the list away. What that scores
  is what files returned for any question earn by themselves; an arm is only as good as its distance from its floor.
- **The interval.** When several arms run together, each prints its recall@3 less the first arm's on the same cases,
  with a 95% interval from 2,000 resamples of the cases (fixed seed). An interval that holds 0 is not a measured difference.

Arms are data (`tests/support/context-bench-arms.ts`): a name, the env ERZA's config loads, and whether the local
embeddings service is on. Presets: `words`, `words+embeddings`, `embed-code-files`, `embed-code-all`
(`ACC_KNOWLEDGE_EMBED_CODE=files|all`). Others: `--arms-file arms.json` (`[{"name", "env", "embeddings"}]`) or
`--arm name:KEY=VALUE,KEY=VALUE` (`embeddings=on` adds Ollama). Every arm has its own index and is searched in lockstep on
the same cases, so a new config key is one more arm, not a code change. Honest mode runs search arms only: graph
expansion and kit routing need the head-mode corpus.

Reproduce: `node tests/support/context-bench.ts --repo erza=. --commits 300 [--arms words,words+embeddings --embeddings erza]`.

### ERZA, words only, measured 2026-11-12 (300 commits)

| Mode | n | R@3 | R@5 | R@10 | R@20 | MRR | chars to first right p50 / p90 | missed |
|---|---|---|---|---|---|---|---|---|
| head, held-out half | 77 | 0.296 | 0.382 | 0.543 | 0.673 | 0.479 | 134,431 / 379,660 | 10% |
| honest, all cases | 143 | 0.194 | 0.315 | 0.427 | 0.554 | 0.308 | 133,708 / 326,355 | 20% |
| honest, newer half | 72 | 0.165 | 0.291 | 0.403 | 0.548 | 0.256 | 211,383 / 375,400 | 22% |

The honest numbers are lower at every cut: held-out recall@3 0.296 to 0.165 on the newer half, recall@20 0.673 to 0.548,
MRR 0.479 to 0.256, and one question in five finds no right file in the 20. The case sets differ (153 head cases against
143 honest ones, since add-only commits drop out), so the halves are close but not identical. These are one run on one
repository; the sample is small and the difference between the two modes is the point, not either absolute figure.

Cost of honesty: 146 parent checkouts took 21.4 s (median 140 ms); the incremental index sync after each took a median
382 ms, p95 1.2 s, 76 s in all for 143 cases. The whole honest run took 1 min 53 s, the head run (with its tuning grid) 1 min 24 s.
Latency per search is unchanged (p50 79 ms).

## Ranking by evidence

Measured 2026-11-12. Code repositories: honest mode, words only, 300 commits each. Document projects: the tuning set of
`tests/support/knowledge-eval.ts` (four small projects that are not software, Arabic and English, 24 questions). The run
now writes one row per case to `--out` (the question, the right files, the rank of the first right file and the top
five), and those rows showed why recall@3 was low.

**What was wrong.** Files were ordered by a count of the question's words they held. Every word counted the same, and a
long prose file holds the most words of any long question, so the same few files led the list whatever was asked.

| Repository | Who filled the top three places | Their share of the right files |
|---|---|---|
| ERZA | Five catalogue files (the shared types, the config reference and its two sources, the README): 244 of 444 places, 55% | 8% |
| B, a TypeScript app with many design documents | Markdown: 602 of 651 places, 92% | 22% |
| C, .NET and TypeScript with product documents | Markdown and PDF: 228 of 264 places, 86% | 6% |

**The change.** A term is worth how unlikely it is to be found by chance, given how common it is. The terms of a file's
best passage count in full; the terms it holds only elsewhere count for less the larger the file is
([the formula](technical/knowledge-search.md#evidence-not-a-count)). Three rankings were measured: **count** (the old
one), **size on every term** (a first version, which discounted the best passage too) and **passage first** (shipped).

| Repository (cases) | Ranking | R@3 | R@5 | R@10 | R@20 | MRR | chars to first right, p50 | missed |
|---|---|---|---|---|---|---|---|---|
| ERZA (148) | count | 0.194 | 0.312 | 0.425 | 0.546 | 0.307 | 143,704 | 22% |
| | size on every term | 0.201 | 0.273 | 0.395 | 0.578 | 0.322 | 58,242 | 20% |
| | passage first | 0.212 | 0.293 | 0.429 | 0.583 | 0.342 | 113,977 | 20% |
| B (217) | count | 0.153 | 0.238 | 0.407 | 0.646 | 0.270 | 194,954 | 16% |
| | size on every term | 0.283 | 0.357 | 0.521 | 0.693 | 0.414 | 41,936 | 13% |
| | passage first | 0.273 | 0.357 | 0.512 | 0.696 | 0.389 | 115,610 | 12% |
| C (88) | count | 0.086 | 0.126 | 0.179 | 0.306 | 0.128 | 1,567,925 | 50% |
| | size on every term | 0.124 | 0.148 | 0.212 | 0.335 | 0.206 | 186,070 | 45% |
| | passage first | 0.114 | 0.142 | 0.210 | 0.342 | 0.153 | 1,515,212 | 44% |

| Document projects | count | size on every term | passage first |
|---|---|---|---|
| Ordinary questions (13): recall@5 / MRR | 0.846 / 0.885 | 0.808 / 0.756 | 0.846 / 0.846 |
| Hard questions (6): recall@5 / MRR | 0.778 / 0.722 | 0.611 / 0.694 | 0.778 / 0.700 |
| Questions with no answer (2): no strong match shown | 2 of 2 | 2 of 2 | 2 of 2 |

Size on every term read far less on code and lost on documents: in a project of documents the long report is often the
answer, and it was marked down for its length. Passage first keeps the documents where the count had them and is
better than the count on all three code repositories at every cut but one (ERZA recall@5). It gives up most of the
saving in reading, and on B and C it finds a little less in the top three than size on every term did. B and C took
no part in writing either formula. The document set is small: one question moves recall@5 by 0.08 on the ordinary
questions and 0.17 on the hard ones, so it can show a loss and cannot rank two close rankings.

The top-three figure is still low everywhere: words alone do not bridge a question written in prose and an answer
written in code.

**The floor** (passage first, each case asked the question of the commit half the list away):

| Repository | R@3 | hit@3 | R@20 | against the real questions, R@3 |
|---|---|---|---|---|
| ERZA | 0.027 | 0.081 | 0.150 | 0.212 |
| B | 0.027 | 0.055 | 0.157 | 0.273 |
| C | 0.000 | 0.000 | 0.027 | 0.114 |

Little of the score comes from files that are returned whatever is asked. The count ranking's floor was not measured.

**Hits** (passage first; the share of cases with at least one right file in the first k):

| Repository | hit@1 | hit@3 | hit@10 |
|---|---|---|---|
| ERZA | 0.203 | 0.419 | 0.649 |
| B | 0.240 | 0.461 | 0.710 |
| C | 0.068 | 0.170 | 0.352 |

**The exponent.** Measured on size on every term, with a temporary switch (recall@3 / recall@10 / chars to first right, p50):

| Exponent | ERZA | B | C |
|---|---|---|---|
| 0.33 | 0.207 / 0.431 / 85,428 | 0.252 / 0.511 / 102,122 | 0.135 / 0.226 / 527,060 |
| 0.5 | 0.201 / 0.395 / 58,242 | 0.283 / 0.521 / 41,936 | 0.136 / 0.224 / 185,954 |
| 0.75 | 0.186 / 0.350 / 45,846 | 0.275 / 0.487 / 20,264 | 0.113 / 0.213 / 59,930 |
| 1 | 0.161 / 0.306 / 34,474 | 0.223 / 0.430 / 16,999 | 0.070 / 0.154 / 39,230 |

A higher exponent reads less and finds less. Between 0.33 and 0.5 recall is level, so 0.5 stays; it was not tuned to
these tables, and it was not measured again for passage first, where it applies only outside the best passage.

**Meaning beside words** (ERZA, 148 cases, passage first, the local 0.6B embedding model):

| Setup | R@3 | R@5 | R@10 | R@20 | MRR | hit@3 | hit@10 | chars to first right, p50 | missed |
|---|---|---|---|---|---|---|---|---|---|
| Words | 0.212 | 0.293 | 0.429 | 0.583 | 0.342 | 0.419 | 0.649 | 113,977 | 20% |
| + vectors for documents only (`off`), fusion as it was | 0.105 | 0.159 | 0.228 | 0.380 | 0.204 | 0.236 | 0.412 | 150,356 | 45% |
| + vectors for documents only (`off`), fusion fair to a file with no vector | 0.232 | 0.301 | 0.429 | 0.577 | 0.352 | 0.453 | 0.655 | 99,459 | 20% |
| + one vector per code file (`files`, the default from 2026-11-12) | 0.240 | 0.338 | 0.514 | 0.628 | 0.386 | 0.480 | 0.791 | 58,552 | 12% |

With vectors for documents only, which was the default, search found less code than words alone: recall@3 was 0.107
lower (95% interval -0.153 to -0.064). Reciprocal rank fusion adds one term for each list a file is in, so every
document had two and every code file one. Two changes came of it:

- A file with no vector takes, in the meaning list, the place it has by words (`fuse` in `hybrid.ts`). That brings
  documents-only back to the level of words, and it covers the minutes or hours in which a project's vectors are still
  being made.
- The default of `ACC_KNOWLEDGE_EMBED_CODE` is `files`. Against words its recall@3 is +0.028 (interval -0.016 to
  0.070, so not a measured difference at three), but a right file is in the first ten for 79% of the cases against
  65%, none is found for 12% against 20%, and half as much is read to reach the first one.

`all`, a vector for every passage of code, was measured only on the count ranking: recall@3 0.327 against 0.267 for
`files` and 0.194 for words there, for about four times the embedding work. It was not measured again.

**Tried and not adopted** (recall@3 / recall@10 / chars to first right on ERZA, B, C):

- Size on every term, as above: the best reading saving, and a loss on document projects.
- Symbol outlines in the index, against one symbol per file (count ranking): ERZA recall@3 0.194 against 0.190. They serve `file_outline`; they do not change the order.
- Documents and code taking turns down the list (on size on every term): 0.208 / 0.355 / 76,938, 0.287 / 0.534 / 27,487, 0.114 / 0.223 / 185,475. Better on B, worse on ERZA and C.
- A strong match measured against the best file instead of the whole question: one of the two questions with no answer was then shown a strong match. With documents-only vectors it also left 49% of the ERZA cases without a right file in twenty, before fusion stopped ordering word hits by that mark.

Limits: three code repositories with English commit messages and one small document set; one run each. No Arabic
question set exists for code. Search latency was measured while other runs shared the machine, so it is not reported here.

## Held-out results (head mode)

| Repo (held-out n) | Arm | R@5 | R@10 | R@20 | MRR | p50 ms | p95 ms | chars |
|---|---|---|---|---|---|---|---|---|
| ERZA (20) | A routing | 0.435 | 0.563 | 0.730 | 0.587 | 50 | 67 | 5233 |
| | B(A) graph | 0.442 | 0.586 | 0.667 | 0.581 | 51 | 112 | 5241 |
| | A+F | 0.435 | 0.563 | 0.730 | 0.587 | 46 | 73 | 5233 |
| | A2 routing + embeddings | 0.498 | 0.619 | 0.764 | 0.605 | 231 | 344 | 5232 |
| | B(A2) graph + embeddings | 0.434 | 0.582 | 0.734 | 0.564 | 215 | 253 | 5165 |
| | A2+F | 0.492 | 0.619 | 0.751 | 0.638 | 214 | 276 | 5234 |
| Kit (3) | A | 0.833 | 0.833 | 1.000 | 0.528 | 27 | 39 | 5245 |
| | B(A) | 0.833 | 1.000 | 1.000 | 0.528 | 27 | 47 | 5278 |
| | A2 | 0.833 | 0.833 | 1.000 | 0.778 | 141 | 143 | 5234 |
| | B(A2) | 0.833 | 1.000 | 1.000 | 0.444 | 155 | 155 | 5234 |
| .NET (103) | A | 0.282 | 0.412 | 0.515 | 0.306 | 167 | 295 | 5321 |
| | B(A) | 0.287 | 0.368 | 0.491 | 0.297 | 171 | 299 | 5317 |
| | A+F | 0.282 | 0.412 | 0.515 | 0.306 | 169 | 311 | 5321 |
| | K kit routing | 0.019 | 0.019 | 0.019 | 0.013 | 1 | 8 | — |

Pooled held-out, each case counting once: A R@10 **0.446** vs B(A) **0.418** (126 cases); A2 **0.647** vs B(A2)
**0.637** (23 cases); A2+F 0.647 with MRR 0.656 vs 0.627.

The fast path fired on 10% of ERZA's and 11% of the .NET repository's held-out questions, never on the kit's.

Index build (words) / no-change re-index / map with imports: ERZA 1.2 s / 0.05 s / 0.3 s (1,761 import edges, 7
unresolved); kit 0.2 s / 0.02 s / 0.04 s; .NET 29.8 s / 0.7 s / 6.0 s (23,748 import edges, 202 unresolved).
Embedding ERZA's 2,614 passages took 126 s.

## Decision

- **Default strategy: routing.** Graph expansion lost on the largest held-out set (.NET, −0.044 R@10) and with
  embeddings on ERZA (−0.037), won small on ERZA words-only (+0.023, 20 cases) and on the kit (3 cases). It improved
  the tuning half and lost on the held-out half, which is overfitting, not a better method. Graph stays as the
  per-project option, with the pooled-tuned parameters as its defaults: 10 seeds, depth 1, decay 0.1, sides with
  more than 30 edges skipped.
- **Fast path: on, coverage 0.5.** It is the threshold that fires most while pooled tuning recall@10 stays within
  0.01; held out it left recall@10 unchanged everywhere, raised MRR with embeddings (0.627 to 0.656) and saved the
  query embedding (p50 231 to 214 ms on ERZA). Without embeddings it changes nothing but skips nothing either.
- **Kit routing is not file retrieval.** Scopes route an agent to the right area and documents; as a file list
  inside a 20-file budget it recalled 2% on the .NET repository.

## Limits

- Commit subjects are a proxy for task descriptions; bodies sometimes name files, which favours word search.
- Small samples on ERZA (20) and the kit (3): their differences are within noise. The .NET set (103) decides.
- A2 was not run on the .NET repository: 68,759 passages at the measured 21 passages/s is about 55 minutes.
- The index is today's tree, not each commit's parent; files changed since may read differently (honest mode above removes this).
- Latency is single-machine, single-run.

Reproduce: `node tests/support/context-bench.ts --repo erza=. --repo kit=<kit checkout> --embeddings erza,kit --commits 400`.
