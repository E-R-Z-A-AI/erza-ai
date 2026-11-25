# Knowledge and search

ERZA keeps one search index per project, built from the files in the project folder and stored in ERZA's own data folder; this page follows a file from the folder walk to a ranked hit, and then the features that sit on that index.

For the screen that uses all of this, see [Knowledge screen](../screens/knowledge.md). The `knowledge` index described first is the one the agent tools and code search use. Documents have their own index, described under [Documents](#documents). For the models that supply meaning vectors, OCR and transcription, see [Models and local services](models-services.md).

## Where the code lives

| Area | Folder under `server/src/features` | Role |
| --- | --- | --- |
| Artifact walk | `artifacts` (`scan.ts`) | Lists the files of a project folder; the index reads this list. |
| Index and search | `knowledge/search` | Extraction, passages, the SQLite store, ranking, vectors, OCR and transcription queues. |
| Retrieval | `knowledge/retrieval` | Picks the strategy (plain routing or graph widening) for every question. |
| Map | `knowledge/map` | Graph of files built from the index: imports, links, meaning, shared entities. |
| Cards | `knowledge/cards` | A short description of each project, built without a model. |
| All projects | `knowledge/everything` | One question across every project's index. |
| Queue | `knowledge/queue` | Indexes projects one at a time. |
| Kit readers | `knowledge/readers.ts`, `knowledge/records.ts`, `knowledge/routes.ts` | Display-only reads of the harness files under `.agents/`. Not part of the search index. |
| Past conversations | `session-search` | A separate index of session messages. |
| Documents | `documents` | A second, separate index for a project's own documents: Docling reading, LanceDB, optional cross-encoder. See [Documents](#documents). |
| Aliases | `projects/aliases.ts` | Other names of a project. |
| Project resolution | `assistant/resolve.ts` | Which project a spoken request is about. |

`knowledge/index.ts` is the public surface of the feature. The composition root `server/src/app.ts` creates one `KnowledgeSearch`, one `KnowledgeMap`, one `KnowledgeRetrieval`, one `ProjectCards`, one `IndexQueue` and one `KnowledgeEverything`, and passes those same instances to the knowledge routes and to the agent tool routes, so the screen and the agent tools never run two syncs or two embedding jobs on one project.

## Where the index files live

| File | Path | Notes |
| --- | --- | --- |
| Project index | `<data dir>/knowledge/<project id>.sqlite` | Characters of the id outside letters, digits, `_` and `-` become `_` (`indexFile` in `knowledge/search/store.ts`). SQLite also creates `-wal` and `-shm` files beside it. |
| Session index | `ACC_SESSION_SEARCH_INDEX`, by default `<data dir>/session-search.sqlite` | Past conversations (see below). |

The data dir is `ACC_DATA_DIR`, or a per-user default named `agent-command-center` (`dataDirOf` in `server/src/shared/config.ts`). An index is a cache: nothing in it is the only copy of anything.

- `IndexStore.open` compares `PRAGMA user_version` with the constant `SCHEMA` in `store.ts`. A different value, or a file that cannot be opened, deletes the file and starts a new one.
- At start, `main.ts` calls `forgetRemovedIndexes`, which deletes every `.sqlite` file in the knowledge folder whose project is no longer registered.
- Removing a project calls `forgetKnowledgeIndex`, and also drops the project from the queue and from the card cache (`onRemoved` in `app.ts`).
- The `backup` command leaves the `knowledge` folder out unless `--full` is given (`server/src/features/lifecycle/backup.ts`).

Tables in a project index: `file`, `passage`, `fts` (FTS5), `meta`, `vector`, `media`.

## Indexing pipeline

```
 project folder
      |
      v
 ArtifactIndex.files()            breadth-first walk, cached for ACC_ARTIFACT_CACHE_MS
      |                           skips ACC_ARTIFACT_SKIP_DIRS, dot folders except .agents,
      |                           credential files, links; stops at ACC_ARTIFACT_SCAN_LIMIT
      v
 KnowledgeSearch.syncPass()
      |  keep only: indexable type, not in ACC_KNOWLEDGE_SKIP_PATHS, not git-ignored
      |  per file: unchanged (bytes, mtime, type)?  -> skip it
      v
 extract / pdfUnits / media plan  -> units { text, location, group }
      |
      v
 toPassages()                     groups of units, cut at ACC_KNOWLEDGE_PASSAGE_CHARS
      |
      v
 IndexStore.put()                 passage rows + FTS5 rows (folded text and file name)
      |
      v   (after the sync, in the background)
 MediaQueue.kick()  ---> OCR / transcription, one file at a time through the model lane
 EmbeddingJob.kick() --> passage vectors, in batches through the model lane
```

### Artifact walk

`ArtifactIndex` in `artifacts/scan.ts` produces the list of files the index works from.

- The walk is breadth first, so a cut-off scan has seen every top-level file before any deep one.
- Limits come from config: `ACC_ARTIFACT_DEPTH`, `ACC_ARTIFACT_SCAN_LIMIT`, `ACC_ARTIFACT_SKIP_DIRS`. The result is cached per project root for `ACC_ARTIFACT_CACHE_MS`; `reindex` asks for a fresh walk.
- Folders whose name starts with a dot are not entered, except `.agents`. Symbolic links are not followed.
- Files that look like credentials (`.env*`, `.pem`, `.key`, `id_rsa` and similar, `secrets.*`, `.npmrc` and similar) are never listed (`isSensitive`).

### What is indexed

`KnowledgeSearch.indexable` accepts a file when it is not sensitive, is not matched by `ACC_KNOWLEDGE_SKIP_PATHS`, and is one of:

- a previewable text type (the `TEXT_TYPES` set in `scan.ts`),
- an Office type read by the built-in reader (`docx`, `xlsx`, `pptx`),
- `pdf`,
- one of the old Office types `doc`, `xls`, `ppt`, which are stored with a reason ("save it as ...") instead of text,
- a media type that a configured OCR or transcription service accepts.

Each rule in `ACC_KNOWLEDGE_SKIP_PATHS` is matched by the `skipped` function: a rule ending in `/` is a folder, a rule containing `/` is one file path, and a bare name matches any path part that starts with it.

### Git ignore handling

ERZA does not parse `.gitignore` itself. `gitIgnored` in `knowledge/search/ignored.ts` runs the configured git with `ls-files --others --ignored --exclude-standard --directory` in the project folder. Paths under an ignored folder, or listed as ignored files, are dropped. Outside a repository, or when git fails, times out or its output is cut, the answer is `null` and nothing is excluded. Because the filter runs on every sync, a file indexed before it was ignored leaves the index.

### Extraction

`extract` in `knowledge/search/extract.ts` turns a file into units: a piece of text, its location and a group. Passages never span groups.

| Format | Reader | Location label |
| --- | --- | --- |
| Plain text and code | `textUnits` in `extract.ts`; UTF-16 with a byte order mark is decoded, a file containing a zero byte is not text | `line N` |
| HTML | tags stripped, line breaks kept so line numbers still match | `line N` |
| `docx`, `xlsx`, `pptx` | `search/office.ts` on top of `search/zip.ts` (inflated size capped by `ACC_KNOWLEDGE_MAX_INFLATED_BYTES`) | section or paragraph; sheet and row; slide |
| `pdf` | `search/pdf.ts` using `unpdf`, page limit `ACC_KNOWLEDGE_PDF_MAX_PAGES`, time limit `ACC_KNOWLEDGE_PDF_TIMEOUT_MS` | `page N` |
| Scanned PDF (no text found) | stored with the reason "Scanned PDF: set up OCR in Models" until the OCR queue reads it | `page N` |
| Images, audio, video | the media queue (below) | `image`, or a time stamp with an optional speaker |

Files larger than `ACC_KNOWLEDGE_MAX_FILE_BYTES` are stored with a "Larger than" reason. A file that cannot be opened (locked, no access) is stored with `bytes = -1`, so the next sync retries it. Text goes through `redactSecrets` before it is split into units, so values that look like secrets are hidden before they reach the index.

### Passages

`toPassages` in `knowledge/search/passages.ts` joins consecutive units of one group up to `ACC_KNOWLEDGE_PASSAGE_CHARS`, preferring to cut at a blank line, and cuts a longer unit into pieces. Each passage keeps one location per line, so a match anywhere in it can say where it sits.

### Storage and full-text search

`IndexStore` in `knowledge/search/store.ts` uses `node:sqlite`.

- `passage` holds the text, the folded text and a folded file name. `fts` is an FTS5 table with `tokenize='trigram'` over the folded text and the name (an external-content table over `passage`).
- `foldText` in `server/src/shared/text.ts` is the single folding used for indexed text and for queries: Unicode NFKD, accents and Arabic marks removed, Arabic letter variants merged (alef forms, alef maqsura, taa marbuta, hamza seats), Eastern Arabic digits turned into ASCII digits, lower case.
- `put` replaces a file's passages inside a transaction. Syncing reads files in batches of `ACC_KNOWLEDGE_INDEX_BATCH` and yields to the event loop between batches, so a first index of a large folder does not stall other requests.
- A file is read again only when its size, modification time or type changed. Files no longer present are removed after the pass.
- Only one sync per project runs at a time; a request that arrives during a pass waits for the same pass.

### Freshness

`ready` runs a sync before every search, so results reflect the folder at most `ACC_ARTIFACT_CACHE_MS` after a change. `reindex` (`POST /api/projects/:id/knowledge/reindex`) forces a fresh walk and also restarts the background jobs, retrying earlier failures.

## Ranking

`rank` in `knowledge/search/rank.ts` and `queryTerms` shape the word search.

1. `queryTerms` folds the question, splits it into terms, keeps an identifier such as `ORDERS_PORT` as one term, strips the Arabic article and its fused prefixes from Arabic terms, removes duplicates and keeps at most `ACC_KNOWLEDGE_QUERY_TERMS`.
2. Each term becomes one quoted FTS5 string joined with `OR`, so nothing the user types is read as query syntax. Candidate passages come from `bm25` with the file name weighted by `ACC_KNOWLEDGE_NAME_WEIGHT`, limited to `ACC_KNOWLEDGE_CANDIDATE_POOL` passages.
3. The trigram index cannot see terms shorter than three characters. When every term is short, `IndexStore.containing` scans the folded text with `LIKE`.
4. The trigram index also finds a term inside another word, so each candidate is checked with `containsTerm`; a passage that holds none of the query's terms is dropped.
5. Files are ordered by the evidence of the query terms they hold, then by their best passage's `bm25`. Each file shows up to `ACC_KNOWLEDGE_HITS_PER_FILE` passages, the ones holding the rarest terms first.
6. A file whose evidence is under `ACC_KNOWLEDGE_STRONG_COVERAGE` of what the whole question is worth is marked `partial`, a weaker lead. Terms no file holds count in that total, so a file that holds one common word of a three-word question is a weaker lead and a question with no answer gets no strong match.

### Evidence, not a count

A term is worth how unlikely it is to be found by chance: `-ln(1 - (1 - p)^(L^a))`, where `p` is the share of all passages that hold the term, `L` is how many passages it had the chance to be in, and `a` is `ACC_KNOWLEDGE_SIZE_EXPONENT` (0.5).

- A rare word counts for more than a common one. "the", "and" or "في" sit in most passages, so they add almost nothing, in any language, with no stop-word list.
- The terms in a file's best passage count in full (`L` is 1, so the value is the word's plain rarity, `-ln p`): one passage is one place, and words that meet there are about one thing.
- The terms the file holds only elsewhere count with `L` set to the file's passage count: a word found somewhere in a large file says less. `a` softens that, because the passages of one file are not independent draws. 0 ignores size; 1 counts every passage as a separate chance.

So a long document whose one section answers the question keeps its place, and a long file that mentions every word somewhere does not take the lead.

`p` comes from the index (`IndexStore.count`, one FTS count per term), with half a passage added to every count so that a term no passage holds is rare and not impossible. The trigram index cannot count a term under three characters, so that term's share is taken from the candidate passages.

`partial` is a word for the reader and not an order. Of a long question no file holds half, so fusion and scope steering do not put word hits in tiers by it; they only keep a file found by meaning alone with a low similarity under the rest (`weak` in `hybrid.ts`).

Before this, files were ordered by a plain count of covered terms. Every word counted the same, and a long prose file covered the most words of any long question, so the same few large documents led the list whatever was asked. A first version of the evidence discounted every term by file size; it read far less on code repositories and lost on document projects, where the long document is often the answer. The numbers for both are in [the context benchmark](../context-benchmark.md#ranking-by-evidence).

The candidate pool is a known limit: for a very common query `total` is a lower bound (a `shortcut` note in `rank.ts`).

After ranking, `KnowledgeSearch.search` builds the hits: a snippet around the matches (`snippet.ts`, length `ACC_KNOWLEDGE_SNIPPET_CHARS`), the location of the matching line, the file's origin (agent, during a session, recent, unknown) from `originResolver`, and a `copies` list when another file holds the same passage text, so identical passages are shown once.

### The fast path

`isFast` in `knowledge/search/fast.ts` decides that the word search is enough. It fires when the question names something exactly (a quoted string, a path, a file name, or an identifier such as `queryTerms` or `ORDERS_PORT`), the best file contains every such name in its text or path, and it covers at least `ACC_KNOWLEDGE_FAST_COVERAGE` of the other terms. On the fast path the meaning search and the graph widening are skipped, and the response says `fastPath: true`. A coverage above 1 disables the path.

A question whose longest word is under `ACC_KNOWLEDGE_MEANING_MIN_CHARS` characters ("ai") also skips the meaning search: the model has nothing to read in two letters, and the question embedding plus the scan of every vector dominate the cost. Whole-word matches still rank as usual ("said" and "email" do not count as "ai").

## Meaning search

Meaning search is optional and needs an embeddings service configured in Models. Without one the search uses words only.

- Vectors live in the same SQLite file, in the `vector` table: one row per passage, with the id of the service that made it and a float32 blob. Vectors are stored at unit length, so cosine similarity is a dot product (`knowledge/search/vectors.ts`).
- The service id includes the adapter, the model and the vector size, so changing any of them makes older vectors count as missing and they are made again. Vectors of another service are ignored.
- `EmbeddingJob` in `search/embed.ts` runs one job per project. It takes batches of passages without a vector from this service (`ACC_KNOWLEDGE_EMBED_BATCH`), embeds them as `document` text prefixed with the path, and records progress in the index, so it resumes after a restart. After a failure it records an error note and stops until the next re-read (`reindex`).
- By default only prose is embedded: Markdown and other text formats, PDF, Office files, images and recordings that were read into text, and the kit's files (`.agents/` and `AGENTS.md`). Code is found by its words and names. `ACC_KNOWLEDGE_EMBED_CODE` chooses: `off` (the default), `files` (one vector per code file, from its path, its symbol names and its first lines, at most `ACC_KNOWLEDGE_EMBED_FILE_CHARS`; stored on the file's first passage, flagged `summary` in the `vector` table), or `all` (every passage). `0` and `1` still mean `off` and `all`. The list of prose types is `PROSE_TYPES` in `vectors.ts`.
- Symbols: for each code file of a language `search/symbols.ts` knows (TypeScript and JavaScript, C#, Java, Kotlin, Python, PowerShell, Go, Rust, Dart) a line-based extractor stores the name, kind and line of its declarations in the `symbol` table, at most `ACC_KNOWLEDGE_SYMBOLS_MAX` per file, without any model. The words of the symbols declared in a passage join the passage's name field, so they rank with the file name; `getUserById` is also read as "get user by id". The `file_outline` agent tool reads the same table.
- `VectorStore.nearest` is brute force over every vector of the service, keeping the best `ACC_KNOWLEDGE_SEMANTIC_POOL` above `ACC_KNOWLEDGE_SEMANTIC_MIN_SCORE`. A `shortcut` comment in the code says this is fine up to tens of thousands of passages and an approximate index would be needed beyond that.
- The two result lists are merged by `fuse` in `search/hybrid.ts` with Reciprocal Rank Fusion over files, constant `ACC_KNOWLEDGE_RRF_K`, meaning weight `ACC_KNOWLEDGE_SEMANTIC_WEIGHT`. A file found only by meaning is shown by its closest passage and is `partial` unless its similarity reaches `ACC_KNOWLEDGE_SEMANTIC_CONFIDENT`. A `partial` file never ranks above a file that is not.
- While vectors are still being built and the search returns fewer than `ACC_KNOWLEDGE_FEW_HITS` hits, the response carries `meaningPending` with the progress.

### The question vector

When the fast path did not fire, `queryVector` embeds the question as a `query`. It only asks if at least one passage already has a vector from the current service.

- The wait is capped by `ACC_KNOWLEDGE_QUESTION_EMBED_TIMEOUT_MS`. Past it the search answers by words alone and the failure is not recorded against the service.
- Other failures are written to the index as a note and show up as the semantic state's error.
- Question vectors are cached in memory, `ACC_KNOWLEDGE_QUESTION_VECTOR_CACHE` entries, keyed by service and text, so one question asked across many projects is embedded once. A failed attempt is removed from the cache.

### Model lane priority

The priority lives in the knowledge feature, not in `features/models`: `ModelLane` in `knowledge/search/lane.ts`. There is one lane per `KnowledgeSearch`, shared by the embedder and the OCR and transcription queue, and it runs one piece of work at a time. Waiting work is ordered by rank, and the ranks are `LANE.question` (0), `LANE.embed` (1) and `LANE.media` (2), so a user's question goes before the embedding backlog, and embeddings go before OCR and transcription. Work that is already running is never interrupted. Waiting work whose abort signal fires is dropped without running.

## OCR and transcription

`knowledge/search/media.ts` reads images, scanned PDFs, audio and video through the services from Models.

- `MEDIA` maps file types to a MIME type and a kind: PDF and images (`png`, `jpg`, `jpeg`, `webp`, `tif`, `tiff`) go to OCR; `mp3`, `wav`, `m4a`, `ogg`, `flac`, `webm`, `mp4`, `mov` go to transcription.
- `mediaPlan` returns a plan only when the configured service lists the MIME type in `accepts`; otherwise the file is stored with a reason such as "No OCR service configured". With no OCR or transcription service at all, media files are not indexed.
- The sync stores a changed media file with a "waiting" reason. `MediaQueue.run` then reads files in the background, at most `ACC_KNOWLEDGE_MEDIA_PER_PASS` per pass, each call going through the model lane at media priority with a timeout of `ACC_KNOWLEDGE_MEDIA_TIMEOUT_MS`.
- Limits: `ACC_KNOWLEDGE_OCR_MAX_BYTES` and `ACC_KNOWLEDGE_TRANSCRIBE_MAX_BYTES`. Images smaller than `ACC_KNOWLEDGE_OCR_IMAGE_MIN_BYTES` are held back, and images in a project of kind `software` are read only on request unless `ACC_KNOWLEDGE_OCR_SOFTWARE_IMAGES` is set. Credential files are never sent.
- Results are cached in the `media` table by file size, time and service id, so an unchanged file is never sent twice. A re-read retries failures.
- OCR output becomes units per page (split at form feeds) for PDFs, and one unit set for an image. Transcripts become one unit per segment with a time stamp and the speaker when the service gives one. Both pass through `redactSecrets`.
- When a media file is read, the embedding job is started again for the project.

## Retrieval strategy

Every knowledge question goes through `KnowledgeRetrieval.ask` in `knowledge/retrieval/service.ts`. The strategy is the project's `retrieval` field or the default `ACC_KNOWLEDGE_STRATEGY`; the allowed values are `routing` and `graph` (`KNOWLEDGE_STRATEGIES` in `contracts/api.ts`).

- `routing`: the search described above.
- `graph`: the same search, then `expander` in `retrieval/expand.ts` widens the files found along the map's import and link edges. The first `ACC_KNOWLEDGE_GRAPH_SEEDS` files hand a decayed share of their score (`ACC_KNOWLEDGE_GRAPH_DEPTH`, `ACC_KNOWLEDGE_GRAPH_DECAY`) to the files they import or link to, in both directions. A file with more edges than `ACC_KNOWLEDGE_GRAPH_MAX_DEGREE` is not followed. Widening is skipped on the fast path. Files reached this way are shown by their first passage, marked `partial`, with a `via` pointing at the file they were reached from.

## Project cards

`ProjectCards` in `knowledge/cards/service.ts` builds a short description of each project without a model: the first paragraph of the README (or `AGENTS.md`), technologies read from manifests (`package.json`, `.csproj`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `pubspec.yaml`, top level and a few first-level folders), entry files from a fixed candidate list, distinctive words from file and folder names, the last work (the git head, or else the newest indexed file), and suggested aliases.

A card is held in memory and rebuilt when the index's last sync time or the git head changes. The size limits are the `ACC_KNOWLEDGE_CARD_*` settings. `GET /api/projects/:id/card` returns it. The assistant's project resolution reads cards (below).

## Aliases

A project has a list of other names. `cleanAliases` in `projects/aliases.ts` trims, collapses spaces, removes duplicates by folded spelling and enforces `ACC_PROJECT_ALIAS_LIMIT` names of at most `ACC_PROJECT_ALIAS_CHARS` characters. The registry applies it when a project is created or patched. A card offers suggested aliases that are not already taken.

## Search across all projects

`KnowledgeEverything` in `knowledge/everything/service.ts` serves `GET /api/knowledge/everything?q=`.

- Every registered project answers through its own `KnowledgeRetrieval.ask`, in parallel, with `ACC_KNOWLEDGE_EVERYTHING_PER_PROJECT` hits at most. Hits are merged by score and cut to `ACC_KNOWLEDGE_EVERYTHING_LIMIT`.
- A project whose folder is gone, or that has no index yet, is reported in `failed`. A project with no index is also put on the index queue, so one search never waits for a first index.
- Scores of different projects are compared directly; the response also lists each project and its hit count.

## Project resolution

`resolveProject` in `assistant/resolve.ts` decides which project a request is about, with no model. It is used by the quick assistant (`assistant/routes.ts`), which supplies project names, aliases and card text and, on a second pass, the projects that a search across all projects landed in.

1. Named: a project name or alias whose words all appear in the request. The longest match wins; ties go to the newest work, and a "(trial)" copy loses to the real project.
2. Current: the project the request was asked from.
3. Scored: the request's words against each project's card text and the hit counts of the search across projects, weighted by `ACC_ASSISTANT_PROJECT_CARD_WEIGHT` and `ACC_ASSISTANT_PROJECT_HIT_WEIGHT`, with a minimum score and a ratio for a clear winner (`ACC_ASSISTANT_PROJECT_MIN_SCORE`, `ACC_ASSISTANT_PROJECT_CLEAR_RATIO`). Two close candidates produce `ask`, which makes the assistant ask which project is meant.

Tools in the personal space use a simpler rule: `target` in `personal/tools.ts` matches a project by exact id or exact name only.

## Index queue

`IndexQueue` in `knowledge/queue/service.ts` indexes projects one at a time in the order asked; asking again for a project already waiting or running does nothing. Each run is `KnowledgeSearch.reindex`; a failure (folder gone) is swallowed and the next project goes on. `GET /api/knowledge/queue` returns `{ running, waiting }`; `POST /api/knowledge/queue` takes `projectIds`. A newly added project is queued when `ACC_KNOWLEDGE_AUTO_INDEX` is on (`onAdded` in `app.ts`).

## Knowledge map

`KnowledgeMap` in `knowledge/map/service.ts` builds a graph of the project's files from the index alone, with no model call. Nodes are indexed readable files. Edges have four kinds, listed from strongest to weakest in `graph.ts`:

| Kind | Source |
| --- | --- |
| `link` | Markdown links, wiki links and path-like words that resolve to an indexed file (`map/links.ts`). |
| `imports` | Static imports of TypeScript/JavaScript, C# (including project references) and Python, resolved without a parser (`map/imports/`). A link that duplicates an import is counted once, as a use. |
| `meaning` | Each file's nearest files by the mean of its passage vectors, above `ACC_KNOWLEDGE_MAP_MIN_SIMILARITY` (`nearestFiles`). Only when vectors exist. |
| `entity` | Files sharing a rare entity: an email, `@handle`, `#tag`, date, amount or capitalised Latin name (`map/entities.ts`). Weighted by rarity. Arabic names are not detected. |

The graph is built once per index state, keyed by the index signature and the vector count. While vectors are still being added only meaning edges change, so requests get the last graph at once and a rebuild runs in the background. Reading is done in batches with a yield between them.

`map/shape/` derives the project's shape from the graph: groups by community detection (`louvain.ts`), hubs and bridges (`centrality.ts`), and file positions from a treemap of the parts and a force layout (`treemap.ts`, `layout.ts`, `octree.ts`). Limits come from the `ACC_KNOWLEDGE_MAP_*` settings.

The same graph feeds two agent tools: `related(...)` returns the neighbours of one file, and `impact(...)` returns the files that depend on a file and the files it depends on, a few levels deep, plus the kit scopes (`.agents/index.generated.json`) that own the file.

## HTTP routes

All routes are served by the Hono app built in `server/src/app.ts`.

| Route | Handler | Purpose |
| --- | --- | --- |
| `GET /api/projects/:id/knowledge/search?q=&limit=` | `knowledge/search/routes.ts` | A question through `KnowledgeRetrieval.ask`. |
| `GET /api/projects/:id/knowledge/index` | same | Index state: files, passages, last sync, skipped files, semantic and media progress. |
| `POST /api/projects/:id/knowledge/reindex` | same | Force a fresh walk and re-read. |
| `GET /api/projects/:id/knowledge/strategy` | same | The effective strategy, the project's own choice and the default. |
| `GET /api/projects/:id/knowledge/map` | same | The map overview. |
| `GET /api/projects/:id/knowledge/map/part`, `/progress`, `/file`, `/graph`, `/path`, `/find` | same | One level of the parts, one file's neighbours, the shape, a path between two files, a file name search. |
| `GET /api/projects/:id/card` | `knowledge/cards/routes.ts` | The project card. |
| `GET /api/knowledge/everything?q=` | `knowledge/everything/routes.ts` | Search across all projects. |
| `GET` and `POST /api/knowledge/queue` | `knowledge/queue/routes.ts` | Queue state and enqueue. |
| `GET /api/projects/:id/knowledge`, `/harness`, `/file` | `knowledge/routes.ts` | The kit's files: router, generated index, skills, handoffs, records. `/file` opens only Markdown under `.agents/`. |
| `GET /api/projects/:id/artifacts`, `/artifact` | `artifacts/routes.ts` | The file list and one text file for preview. |
| `GET /api/projects/:id/documents`, `POST /api/projects/:id/documents/reindex`, `POST /api/documents/search`, `POST /api/documents/ask` | `documents/routes.ts` | The document index (see [Documents](#documents)). |

The `limit` parameter of a search must be a positive whole number and is capped at `ACC_KNOWLEDGE_SEARCH_LIMIT`.

## Agent-facing tools

ERZA's built-in MCP server, `mcp-server/erza-tools.ts`, runs next to each session and calls the bridge. It is told the project through an environment variable and sends the bridge token. The bridge side is `agentToolRoutes` in `server/src/features/agent-tools/routes.ts`, under `/api/projects/:id/tools/`.

| Tool | Bridge route | Backed by |
| --- | --- | --- |
| `knowledge_search` | `knowledge-search` | `KnowledgeRetrieval.ask`, same strategy and limits as the screen. |
| `related_files` | `related-files` | `KnowledgeMap.related`. |
| `impact` | `impact` | `KnowledgeMap.impact`. |
| `transcribe_file`, `ocr_file` | `transcribe`, `ocr` | The configured Models services, directly on one project file. |
| `session_search` | `session-search` | `SessionSearch` (below). |

Tools offered only in the personal space (`mcp-server/personal-tools.ts`, bridge routes in `server/src/features/personal/tools.ts`): `project_knowledge_search` (search one named project) and `search_everything` (`KnowledgeEverything`). The bridge refuses these for any session outside the personal space, and a project excluded from memory is out of reach.

Tool output is read-only, truncated at the tool text limit, and search results are fenced as untrusted text by the MCP server.

## Session search

`features/session-search` is a separate, smaller index of past conversations, stored in `ACC_SESSION_SEARCH_INDEX`. It uses the same ideas: SQLite, FTS5 with the trigram tokenizer over folded text, and a scan for terms shorter than three characters.

- `SessionSearch.sync` compares a signature (update time, event count, title, project name) of each conversation with the stored one and re-reads only the changed ones, in slices with a yield between them. A first build of more than one batch reports progress. Deleted conversations are removed. `main.ts` starts a sync at boot and `app.ts` re-syncs after a turn settles and after a session is deleted.
- Quoted parts of a query must appear as written; other words rank. Results are ordered with a recency half-life (`ACC_SESSION_SEARCH_HALF_LIFE_DAYS`) and limited per conversation.
- Routes: `GET /api/session-search`, `GET /api/session-search/index`, `POST /api/session-search/reindex`, and the agent route `POST /api/projects/:id/tools/session-search`.
- Memory rules apply to the agent route: a project excluded from memory, or memory paused, shares nothing. The agent route logs counts to the Activity log, never the query or the result.

## Documents

`server/src/features/documents` finds passages in a project's own documents (PDF, Word, Excel, PowerPoint, HTML, Markdown, text and scans). It is a separate index with its own store, models and routes. Nothing in `knowledge/search` or `knowledge/retrieval` was changed for it, and the agent tools do not call it. The Knowledge screen's "Ask documents" tab uses it (`web/src/features/documents`, see [Web app](web-app.md)). Measured results are in [Documents benchmark](../documents-benchmark.md).

| File | Role |
| --- | --- |
| `service.ts` | `DocumentIndex`: which files, the indexing pass, search, fusion and answers. |
| `parse.ts` | `DocumentParser`: runs Docling, walks its JSON, reads Markdown and text, runs pdftotext. |
| `textLayer.ts` | The Arabic check and repair: `checkPage`, `unreverse`, `plain`. |
| `chunk.ts` | `chunksOf`: sections cut into chunks. |
| `models.ts` | `DocumentEmbedder` and `DocumentReranker`. |
| `store.ts` | `DocumentStore`: one LanceDB table and a manifest per project. |
| `routes.ts` | The four routes. |

### Which files

`DocumentIndex.wanted` takes the artifact walk (the list the knowledge index also starts from) and keeps files of the project's document types: `ACC_DOCUMENTS_TYPES` for a project that is not software, and only `ACC_DOCUMENTS_SOFTWARE_TYPES` (`pdf,docx,pptx,xlsx`) for a `software` project, whose Markdown and code stay with code search. It drops credential files, empty files, files over `ACC_DOCUMENTS_MAX_FILE_BYTES`, and anything past `ACC_DOCUMENTS_MAX_FILES`.

### Reading

- Markdown and text are read in the bridge (`fromText`); `#` headings become the section path.
- Everything else goes to Docling in batches of `ACC_DOCUMENTS_DOCLING_BATCH`, as `docling --to json --output <temp folder> <files>`, because Docling loads its models once per run. The command is `ACC_DOCUMENTS_DOCLING` (`docling` on `PATH` by default). If it is not found, each file is skipped with a reason that says how to install it (`uv tool install docling`), and the state's `problem` says so. Files that share a stem are run separately, since Docling names its output by stem.
- `fromDocling` walks the JSON tree from `body` in reading order. A title or section header sets the section path (by level), a table becomes rows joined with ` | `, and page headers, page footers and footnotes are dropped. Each block keeps the page it came from; a document without pages has none.

### Arabic text layer

Docling's PDF parser can break an Arabic line at a diacritic or ligature, set the pieces left to right, and reverse the digits of a number. A PDF's own text layer, read by pdftotext, keeps the logical order. For a PDF in which Docling found Arabic, and only if pdftotext is found, `DocumentParser.layerOf` runs `pdftotext -enc UTF-8` and splits its output into pages at form feeds. pdftotext is `ACC_DOCUMENTS_PDFTOTEXT`: an absolute path, or a name found on `PATH`, or on Windows the `ucrt64` or `mingw64` folder of Git for Windows. Without it, Docling's text stands.

- `checkPage` compares one page. Agreement is the share of Docling's Arabic words (marks removed, longer than one letter) that the layer also has. A word counts as broken when it cannot be Arabic: it starts with a diacritic, `ة` or `ى`. A number counts as broken in Docling when only its reverse is in the layer. The page is taken from the layer when the layer has Arabic words, agreement reaches `ACC_DOCUMENTS_LAYER_AGREEMENT` (0.5), and the layer has fewer broken words than Docling.
- A replaced page is cut into blocks by the layer's lines. Docling's headings on that page are matched to the layer's lines by shared words (at least 0.6), so the section path survives.
- `plain` turns the direction marks pdftotext wraps around a number into spaces and folds Arabic presentation forms to normal letters.
- A PDF that stores Arabic in visual order leaves some runs backwards. `unreverse` turns a run only around a word that cannot be Arabic forwards, or a backwards `ال`, and lets neighbouring words join when the same document says their reverse more often. It runs up to four times, counting the document's words again after each pass, and only where a text layer was read.

On two research reports the check cut impossible words from 268 to 6 and from 583 to 0, with no change to correct files ([Documents benchmark](../documents-benchmark.md)).

### Chunks, vectors and the store

- `chunksOf` never crosses a section, fills a chunk up to `ACC_DOCUMENTS_CHUNK_CHARS`, and cuts a longer block at sentence ends. Each chunk keeps its first and last page and a `context`: the document title, the section path and the text. The context is what is embedded and word-indexed, so a passage that never names its subject is still found by it.
- `DocumentEmbedder` calls Ollama's `/api/embed` at `ACC_DOCUMENTS_EMBED_URL` with `ACC_DOCUMENTS_EMBED_MODEL` (bge-m3 by default), `ACC_DOCUMENTS_EMBED_BATCH` chunks per request. Each batch, and each cross-encoder scoring, runs inside the app's model meter as an `embeddings` call (provider `documents` or `documents-rerank`), so the daily call limit (`ACC_MODEL_CALLS_PER_DAY`), the concurrency limit, the call log and the health shown on the Models screen cover them. They still go to Ollama at `ACC_DOCUMENTS_EMBED_URL` and to the local cross-encoder, not to the embeddings service chosen on the Models screen. A large first indexing can reach the daily limit; it stops with a message naming the limit and continues the next day.
- `DocumentStore` keeps one LanceDB table, `chunks`, in `<ACC_DOCUMENTS_DIR>/<project id>/`, next to `manifest.json` (indexed time, embedding model, and per file its size, modified time, chunk count and error). A passage's id is a SHA-1 of the project id, the file and the chunk number. LanceDB keeps no nulls, so a document without pages stores page 0. After every batch the word index on `context` is rebuilt: an n-gram tokenizer of `ACC_DOCUMENTS_NGRAM` letters (3), not prefix-only, with ASCII folding, so Arabic words are found with or without their prefixes.

### The indexing pass

`DocumentIndex.index` runs one pass per project at a time; a second request gets the same pass. `POST /api/projects/:id/documents/reindex` starts it in the background and answers 202 with the state at that moment.

- Only files whose size or modified time changed, or that failed last time, are read again. A different embedding model re-reads everything. Files no longer present are removed from the table.
- A file whose read fails (Docling error, no text, embedding error) keeps the passages of its last good read, is recorded with its error, and is tried again next pass.
- A project folder that is missing (an unplugged drive) stops the pass with an error and leaves the index as it was, because it would otherwise read as every file deleted. The error shows as the state's `problem` until a pass finishes.
- The manifest is saved after each batch of files, so an interrupted pass resumes.

### Search and answers

`DocumentIndex.search` embeds the question (if that fails it records a problem and searches by words only), then asks each project's store for `max(limit, ACC_DOCUMENTS_RERANK_POOL)` results.

| Question vector | Store call |
| --- | --- |
| yes | `hybrid`: LanceDB's own query over the word index and the vectors (cosine), joined by its reciprocal rank fusion (`RRFReranker`) |
| no | `words` only |

Across several projects the lists are joined by `fuse`, reciprocal rank fusion with constant 60. A request body without `projectId` searches every project. The response lists `ACC_DOCUMENTS_SEARCH_LIMIT` hits, each with the file, title, section, page range and text, says in `how` whether words, meaning and the cross-encoder were used, and carries any `problems`.

The cross-encoder is off unless `ACC_DOCUMENTS_RERANK=1`. `DocumentReranker` loads `ACC_DOCUMENTS_RERANK_MODEL` once, on first use, with transformers.js (ONNX) into `ACC_DOCUMENTS_MODELS_DIR`, then re-orders the top `ACC_DOCUMENTS_RERANK_POOL` results.

- Device `auto` (`ACC_DOCUMENTS_RERANK_DEVICE`) tries DirectML on Windows and falls back to the CPU; elsewhere it uses the CPU. Precision `auto` (`ACC_DOCUMENTS_RERANK_DTYPE`) is fp16 on the GPU and q8 on the CPU.
- Every question and passage pair is padded to `ACC_DOCUMENTS_RERANK_TOKENS` tokens. DirectML compiles a new program for every input length, which took seconds per question; one fixed shape avoids that. Passage text is cut at `ACC_DOCUMENTS_RERANK_CHARS`.
- If it fails, the fused order stays and a problem is reported. On the evaluation set it ranked no better than the fusion alone (right page first 81% against 88%) and cost about 0.8 s per question on the GPU and 12 s on the CPU, which is why it is off.

`DocumentIndex.answer` takes the best `ACC_DOCUMENTS_ANSWER_CHUNKS` passages, numbers them, and asks the chat model from Models (`ACC_DOCUMENTS_ANSWER_MAX_TOKENS`, `ACC_DOCUMENTS_ANSWER_PROMPT`) to answer from them only. The request names the language (Arabic when the question has Arabic script, else English), because a small local model left to infer it answered an English question in Chinese. Citations are the `[n]` numbers in the reply that match a passage; an answer that cites none carries a problem note. Without a chat model only the passages come back. An empty question, or one over `ACC_PROMPT_LIMIT_CHARS`, is refused with 400.

On 40 questions over 14 documents, the right document came first for 93% with this index and 78% with the knowledge search plus qwen3-embedding; the right page came first for 88% and 38%.

## Extending

- A new file format: add a reader that returns units, call it from `extract` (or the media table), and make `indexable` accept the type. If extraction output changes, bump `SCHEMA` in `store.ts` so older indexes are rebuilt.
- A new tunable: add it to `server/src/shared/config.ts` and read it from config; this feature has no literal limits in its code.
- A new edge kind: add it to the map's `KnowledgeEdgeKind` type in `contracts/api.ts`, produce edges in `KnowledgeMap.build`, and give it a weight in `ACC_KNOWLEDGE_MAP_GRAPH_WEIGHTS`.
