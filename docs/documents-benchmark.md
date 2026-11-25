# Documents benchmark: retrieval over a document set

Does the documents pipeline (Docling, bge-m3, an n-gram word index in LanceDB, reciprocal rank fusion, a local
cross-encoder) find the passage that answers a question better than ERZA's existing knowledge search? Measured on
2026-11-14 with `tests/support/documents-bench.ts`. It is free, local, and deterministic apart from latency. Only
aggregate numbers are kept here: the questions and the corpus quote private documents and stay in ERZA's data folder
(`evaluations/`).

## Method

- **Corpus.** 14 documents, Arabic and English: 4 PDFs with Arabic text, 3 PDFs in English or mixed,
  and 7 Word files. They are decision briefs, product and architecture specs, research reports, a brand book, bank API
  specs, a requirements document and test notes. The corpus gives 530 chunks.
- **Questions.** 40 questions, 21 Arabic and 19 English, each with a known answer, its file and, for PDFs, its page.
  They were written from the documents in the person's own words. Where two files hold the same answer word for word
  (the Arabic and English decision briefs), either file counts.
- **Metrics.** recall@k is whether the right document is among the first k distinct documents. MRR is computed over
  documents. page@k is whether the right page is among the first k chunks; it applies to the 16 questions that have a
  page. Latency is the median per question on this machine (Windows, an NVIDIA GPU through DirectML for the
  cross-encoder, Ollama on the GPU).
- **Arms.** Each arm runs on the same questions and corpus, each with its own temporary index:
  - *before*: ERZA's knowledge search with words only.
  - *before*: words plus `qwen3-embedding:0.6b`, the configured embedding model.
  - LanceDB words only.
  - LanceDB bge-m3 only.
  - LanceDB hybrid (RRF).
  - *after*: hybrid plus `bge-reranker-v2-m3`.

## Results

| Arm | @1 | @3 | @10 | MRR | page@1 | page@5 | median |
|---|---|---|---|---|---|---|---|
| before: ERZA words | 70% | 93% | 93% | 0.80 | 38% | 44% | 24 ms |
| before: ERZA words + qwen3-embedding | 78% | 93% | 98% | 0.85 | 38% | 44% | 172 ms |
| LanceDB words (n-gram BM25) | 93% | 100% | 100% | 0.96 | 88% | 100% | 12 ms |
| LanceDB bge-m3 | 85% | 98% | 100% | 0.92 | 69% | 94% | 158 ms |
| LanceDB hybrid (RRF) | 93% | 100% | 100% | 0.96 | 88% | 100% | 121–171 ms |
| after: hybrid + bge-reranker-v2-m3 | 93% | 100% | 100% | 0.96 | 81% | 100% | 855 ms |

Arabic only, before then after (hybrid + reranker): @1 rose from 71% to 86%, and page@1 from 33% to 78%.

What the numbers say:

- **The pipeline wins on documents.** It finds the right document first 93% of the time, against 78% for the live
  setting, and the right page first 81–88% of the time, against 38%. Docling's pages and headings are most of the
  page gain: ERZA's existing search reads PDF lines, not sections.
- **The cross-encoder adds nothing on this set.** It ranks documents the same and puts one more page question
  (one of 16) below the first place. It costs about 0.7 s per question on the GPU. On the CPU it cost 7–15 s until
  inputs were padded to one length.
- **The set favours words.** It is small and was written from the passages themselves, so the word index alone
  scores as high as the hybrid. Paraphrased questions are where a cross-encoder usually earns its cost; a larger,
  less literal set is needed before deciding whether to keep it. The second run below decides it for now.
- **Code ranking is unchanged.** It is frozen, and no file under
  `server/src/features/knowledge/search` or `retrieval` changed. `context-bench.ts --repo erza=. --commits 100 --arms
  words` on the same day (honest mode, 57 cases): R@10 0.401, MRR 0.298, hit@1 0.175. Before and after are the same
  code.

## Answers with citations

`--answers` has the configured chat model (`qwen2.5:7b` in Ollama) answer every question from the six best passages.
It counts answers that cite a passage, that cite the right document, and that are in the question's language.

| Request | Cite a passage | Cite the right document | In the question's language | Median |
|---|---|---|---|---|
| Language left to the model | 39/40 | 39/40 | 31/40 (some English questions answered in Chinese) | about 20 s |
| Language named in the request | 39/40 | 37/40 | 40/40 | 22 s |

An answer that cites nothing says so beside it. While the chat model holds the GPU, the cross-encoder slows from about
0.9 s to about 6 s per question.

## Second run: Arabic PDF repair and the reranker decision (2026-11-14)

**What was wrong with the Arabic PDFs.** The earlier note said Docling returned "reversed character order". Checked
against the PDFs' own text layer (pdftotext, which ships with Git for Windows), it is three different defects, and the
PDFs themselves are fine:

- Docling's PDF parser broke Arabic lines at diacritics and ligatures and set the pieces left to right
  ("قابلة للتتبّع والمراجعة" came out as "ّع والمراجعة قابلة للتتب").
- It reversed the digits of numbers inside Arabic lines ("2026" as "6202").
- One report stores its Arabic in visual order. pdftotext reads that one backwards, and Docling reads most of it right
  but leaves some runs backwards ("ةيرشبلا" for "البشرية").

Reversing text wholesale would corrupt the PDFs that are right, so the repair works only on evidence (see
`server/src/features/documents/textLayer.ts`):

- A page is taken from the text layer only where the layer shares at least half of Docling's Arabic words and has
  fewer impossible words (a mark with no letter, a word starting with ة or ى) or reversed numbers.
- A run is turned around only when it holds such a word or a backwards "ال" whose forward word the document has.

Measured on the corpus:

- Impossible words fell from 268 to 6 in one research report, from 583 to 0 in the other, and from 35 to 2 in the
  Arabic brief.
- The share of Arabic words also found in the two Arabic Word files, an independent vocabulary, rose on every Arabic
  PDF: from 49.2% to 58.5% on the visual-order report, and by 0.2 to 1.0 points on the rest.
- No line of the Arabic Word files and no word of the correct PDFs changed.

**Retrieval, same 40 questions, on an index rebuilt with the repair.** The results are identical to the first run, to
three decimals. Only 12 questions are about the four affected PDFs, and they were written from passages that Docling
had already read correctly, so this set cannot show the repair. A question about a passage Docling broke would show it.

| Arm | @1 | MRR | page@1 | median |
|---|---|---|---|---|
| LanceDB words | 93% | 0.96 | 88% (14/16) | 23 ms |
| LanceDB hybrid (RRF) | 93% | 0.96 | 88% (14/16) | 129 ms |
| hybrid + reranker, pool 30, GPU fp16 | 93% | 0.96 | 81% (13/16) | 985 ms |
| hybrid + reranker, pool 10 | 93% | 0.96 | 81% | 927 ms |
| hybrid + reranker, CPU q8 | 93% | 0.96 | 81% | 12.1 s |
| reranker order fused with the hybrid order (RRF) | 88% | 0.94 | 94% (15/16) | 1,028 ms |

**Why the reranker scored lower.** It is not a setting:

- The pool size and the precision (q8 on the CPU, fp16 on the GPU) give the same ranks on every question.
- Question by question, it moves the right page up for two questions and down for two others. It moves the right
  document up for one and down for one.
- Net, it loses one page question of 16. On 40 questions that is noise, not a defect, and not a gain either.
- Fusing its order with the hybrid order wins one page question and loses two document questions.

**Decision: the reranker is off by default** (`ACC_DOCUMENTS_RERANK=0`). No arm shows a gain that pays for 0.8 s per
question on the GPU, about 6 s while the chat model holds the GPU, or 12 s on the CPU. It stays one setting away for a
larger, paraphrased evaluation set, which is where cross-encoders usually earn their cost. Re-measure there before
turning it on.

## Known limits

- The visual-order report still has short backwards fragments that carry no evidence word: about 58% of its Arabic
  words are known, against 60–62% for the correct PDFs.
- Where pdftotext cannot be found, Docling's text is used as it is.
- One English-language Word file (the match ticker) gives a single chunk: it is mostly images.

Reproduce: `node tests/support/documents-bench.ts [--arms hybrid] [--answers]`. Set `ACC_DOCUMENTS_DIR` to reuse an
index built by an earlier run.
