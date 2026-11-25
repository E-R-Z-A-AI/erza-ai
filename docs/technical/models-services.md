# Models and local services

ERZA talks to AI models for four narrow jobs (meaning search, transcription, OCR and a small chat model), through one gateway that meters every call, asks for consent before anything leaves the computer, and keeps keys out of its settings.

This page covers the server side. For the screen, see [Models screen](../screens/models.md); for how knowledge search uses these services, see [Knowledge and search](knowledge-search.md). These models are separate from the agent runtimes that run sessions; see [Sessions and runtimes](sessions-runtimes.md).

## Where the code lives

| Folder under `server/src/features` | Role |
| --- | --- |
| `models` | The four categories, their adapters, the gateway, the meter, saved settings and the `/api/models` routes. |
| `api-providers` | The registry of providers the person added, the key vault, presets, model discovery, local server detection and Ollama downloads. |
| `lifecycle` (`supervisor.ts`) | Starts and watches local services such as Ollama or whisper.cpp. |
| `voice` | One route that turns a recording into text with the transcription service. |
| `assistant` | The quick assistant, which uses the chat model. |
| `documents` | Embeds and re-ranks document passages with its own clients (below); it is not a model category. |

The code reaches model services only through `ModelServices` (`models/services.ts`): `embeddings()`, `transcriber()`, `ocr()` and `chat()` each return a service or `null` when the category is not ready. The interfaces are in `models/types.ts`.

## Categories and adapters

There are four categories (`MODEL_CATEGORIES` in `contracts/api.ts`) and three adapters (`MODEL_ADAPTERS`). An adapter is a protocol; `AdapterDef.build` in `models/adapters/adapter.ts` lists the categories it can serve, and `adaptersFor` derives the answer shown in the table.

| Category | Interface | Adapters that serve it | Used for |
| --- | --- | --- | --- |
| `embeddings` | `EmbeddingService` | `openai-compatible`, `ollama` | Meaning search in Knowledge, and skill suggestions. |
| `transcription` | `Transcriber` | `openai-compatible`, `whisper-cpp` | Audio and video in Knowledge, voice input, the `transcribe_file` tool. |
| `ocr` | `OcrService` | `openai-compatible`, `ollama` | Scanned PDFs and images in Knowledge, the `ocr_file` tool. |
| `chat` | `ChatService` | `openai-compatible`, `ollama` | The quick assistant, skill suggestions, memory proposals, skill merge and grow. |

How each adapter implements its categories:

| Adapter | Probe path | Endpoints it calls | Notes |
| --- | --- | --- | --- |
| `openai-compatible` | `/models` | `/embeddings`, `/audio/transcriptions`, `/chat/completions` (OCR and chat) | The base URL includes the version segment. OCR sends the file as a data URL; a PDF goes as a `file` part, an image as an `image_url` part. A JSON schema for chat goes as `response_format`. Needs a model name. |
| `ollama` | `/api/version` | `/api/embed`, `/api/chat` (OCR and chat) | OCR takes images only; a PDF listed as accepted is ignored. Chat sets `think: false` and passes the JSON schema as `format`. Needs a model name. |
| `whisper-cpp` | `/` | `/inference` | Transcription only. The server loads its model at start, so no model name is sent. |

Details shared by adapters:

- Embedding vectors are cut to the configured size and re-normalised (`fit` in `adapters/vectors.ts`); a model that returns fewer numbers than the configured size is an error. The service id is `<adapter>:<model>:<dimensions>`, which Knowledge uses to tag stored vectors.
- For queries, the optional `queryPrefix` setting is put in front of each text; documents are sent as they are.
- Transcripts from OpenAI-style `verbose_json` or `diarized_json` and from whisper.cpp are converted to segments with start, end, speaker and text by `adapters/transcript.ts`. Speaker labels are requested by the `diarize` setting: `openai-diarized-json` for `openai-compatible`, `whisper-cpp` for the whisper.cpp adapter, `off` otherwise (`MODEL_DIARIZE`).
- Chat replies have `<think>` blocks removed (`withoutThinking`).
- `ChatService.complete` takes `maxTokens`, a JSON schema, an abort signal and `whole`. With `whole: true` the reply is used as a complete text, so a reply that stopped at the token limit (`done_reason` `length` for `ollama`, `finish_reason` `length` for `openai-compatible`) throws "The model stopped at its token limit, so its reply is incomplete." (`CUT_OFF` in `adapters/chat.ts`) instead of being returned cut off. The doc drafts use it, since a cut-off file written over a doc would lose its end.
- Providers speaking `anthropic-compatible` can be stored and listed, but no adapter serves any category with that protocol (`adapterOf` returns `null` for it), so a category cannot use one.

## Settings

A category's effective settings (`ModelSettingsStore.effective`) are the environment defaults, overridden by what the person saved, and, when a provider is chosen, the adapter, base URL and key variable come from that provider.

| Layer | Source |
| --- | --- |
| Defaults | `ACC_MODEL_<CATEGORY>_<FIELD>`, read in `modelSettings` in `server/src/shared/config.ts`. |
| Saved | `models.json` in the data folder (`models/settings.ts`). Written through `PUT /api/models/:category`. |
| Provider | `providerId` in the saved settings. It replaces `adapter`, `url` and `keyEnv`. |

The `<CATEGORY>` part is `EMBEDDINGS`, `TRANSCRIPTION`, `OCR` or `CHAT`, and the fields follow the comment in `config.ts`:

| Variable suffix | Meaning |
| --- | --- |
| `_ADAPTER` | One of `openai-compatible`, `ollama`, `whisper-cpp`; anything else stops startup. |
| `_URL` | Base URL of the service. |
| `_MODEL` | Model name sent to the service. |
| `_KEY_ENV` | Name of the environment variable that holds the key, never the key. |
| `_DIMENSIONS` | Embeddings: vector size. Required to be ready. |
| `_ACCEPTS` | Comma list of accepted MIME types. Defaults to common audio types for transcription and `image/png,image/jpeg,image/webp` for OCR; empty otherwise. |
| `_ENABLED` | A category is on unless this is `0`. |
| `_SAMPLE` | Absolute path of a file for the Test button. |
| `_DIARIZE` | Transcription: one of `off`, `openai-diarized-json`, `whisper-cpp`. |
| `_QUERY_PREFIX` | Embeddings: text put before a query (`\n` stands for a newline). |

Global limits for model calls (names from `config.ts`):

| Variable | Effect |
| --- | --- |
| `ACC_MODEL_MAX_FILE_BYTES` | Largest file a model call may send. |
| `ACC_MODEL_TIMEOUT_MS` | Time allowed for one call. |
| `ACC_MODEL_MAX_CONCURRENT` | Calls per category at once. |
| `ACC_MODEL_CALLS_PER_DAY` | Daily cap per category. |
| `ACC_MODEL_ACTIVITY_WINDOW_MS` | Window over which Activity log rows are merged. |
| `ACC_MODEL_FIELD_CHARS` | Longest text in a setting. |
| `ACC_MODEL_OCR_PROMPT` | The instruction sent with each OCR request. |
| `ACC_MODEL_CHAT_TEMPERATURE`, `ACC_MODEL_CHAT_MAX_TOKENS` | Chat sampling and default reply size. |
| `ACC_MODEL_CHAT_KEEP_ALIVE` | Ollama `keep_alive` (a number is sent as a number). Default `30m`. |
| `ACC_MODEL_CHAT_PREWARM` | On by default: `warmup.ts` starts `ollama serve` when Ollama on this computer is installed but not answering, loads the chat model at start and when the Chat setting changes, and a quick-assistant request waits for a load in flight (`ACC_ASSISTANT_WARM_WAIT_MS`). A model loaded longer ago than `ACC_MODEL_CHAT_WARM_FRESH_MS` is loaded again before a request. |
| `subscription` adapter | The Chat role through a signed-in Claude Code or Codex: url `cli://claude` or `cli://codex`, model optional. Each call starts the program in an empty temp folder with no tools, no MCP, no settings and no key (`adapters/subscription.ts`, `adapters/cli.ts`). Offered on the Models page only when the program is signed in. |

`ModelSettingsStore.save` validates every field (adapter must serve the category, URLs are `http` or `https` without credentials, `keyEnv` must look like a variable name, `sample` must be an absolute path, `diarize` other than `off` only for transcription). A `null` value returns a field to its environment default. An unreadable `models.json` is set aside with `quarantine`, never overwritten. A category's settings saved before the provider registry existed are migrated once into a provider, keeping a copy as `models.before-providers.json`.

### Readiness

`ModelServices.status` computes why a category is not usable; `problem` is the first failing rule in `ModelServices.problem`:

1. The provider it used was removed.
2. No adapter, or the adapter does not serve the category.
3. No base URL, or no model name where the adapter needs one.
4. The key is missing: the environment variable is unset, or the stored key is gone.
5. A category rule from `models/categories.ts`: embeddings need dimensions; transcription and OCR need at least one accepted type.
6. The category is turned off.
7. The host is not on this computer and consent has not been given.

Only when all pass is a service built. Built services are cached until the settings revision changes (the revision adds the settings store's changes and the provider registry's).

`POST /api/models/:category/test` runs the category's test in `categories.ts`: one word embedded, a chat call asking for `ok`, or, for transcription and OCR, the configured sample file, or just a request to the adapter's probe path when no sample is set. A test never sends a personal file.

## Document models and tools outside the gateway

The documents feature (`server/src/features/documents`, see [Knowledge and search](knowledge-search.md#documents)) uses models and tools that are not one of the four categories and do not pass through the gateway, so consent above does not apply to them. Their calls do run inside the same meter as `embeddings` calls, so the daily cap, the call log and the health cover them. Each has its own setting in `docs/configuration.md`.

| What | How it is reached | Setting |
| --- | --- | --- |
| bge-m3 embeddings of document chunks | `DocumentEmbedder` posts to Ollama's `/api/embed` | `ACC_DOCUMENTS_EMBED_URL`, `ACC_DOCUMENTS_EMBED_MODEL` |
| The cross-encoder (`onnx-community/bge-reranker-v2-m3-ONNX` by default), off by default | `DocumentReranker` runs it in the bridge with `@huggingface/transformers`; DirectML fp16 on Windows, else the CPU in q8; files are downloaded on first use into `ACC_DOCUMENTS_MODELS_DIR` | `ACC_DOCUMENTS_RERANK` and `ACC_DOCUMENTS_RERANK_*` |
| Docling, which reads PDF, Office, HTML and scanned files | A child process per batch; installed by the person (`uv tool install docling`) | `ACC_DOCUMENTS_DOCLING` |
| pdftotext, which reads a PDF's own text layer | A child process; found on `PATH` or inside Git for Windows | `ACC_DOCUMENTS_PDFTOTEXT` |
| The chat model for answers | The `chat` category above, through the gateway | Models screen |

The repository depends on `@lancedb/lancedb` 0.41.0 and `@huggingface/transformers` 4.3.2, and, for cost reading, `ccusage` 20.0.45, all at exact versions. Docling and bge-m3 are not in the repository.

## Cloud hosts and consent

`isLocal` in `server/src/shared/place.ts` treats only `localhost`, `[::1]` and `127.x.x.x` as local. Everything else counts as cloud, including a computer on the local network, because what is sent leaves this computer.

Before a JSON request goes to a cloud host, every string in its body passes through `redactSecrets` (`shared/redact.ts`): private keys, common API key and token formats, passwords in connection strings and `password=`-style values are replaced (`redactBody` in `gateway.ts`, on unless `ACC_MODEL_REDACT_CLOUD=0`). Long base64 runs (images and audio) are left as they are, since a key pattern could match inside them by chance. Local hosts get the text unchanged.

- A category on a cloud host is not built until consent exists. The status line is "Waiting for your consent to send data to <host>."
- Consent belongs to a host. For a typed-in address it is stored per category in `models.json` with the host, and pointing the category at another host asks again. For a registry provider, one consent covers every category that uses the provider, and changing the provider's host clears it.
- Routes: `POST /api/models/:category/consent` (refused with 409 for a local service) and `.../revoke`. The consent screen text for each category is the `sends` field in `models/categories.ts`, which lists what that category sends.
- Cloud use by other features is gated separately: the memory proposer sends to a chat model on another computer only when the memory setting `cloudProposals` is on (`chatCloud` in `app.ts`, `memory/proposer.ts`), and skill grow checks the same setting (`skills/grow/routes.ts`).
- Provider discovery and tests obey the same rule: `ApiProviders.models` returns no list and a message until a cloud provider has consent, and `POST /api/providers/:id/test` answers 409, because even a model list carries the key.

## Metering

Every call from an adapter passes through `createGateway` in `models/gateway.ts`, which wraps it in `Meter.run` (`models/meter.ts`).

- Daily cap: when a category's count for the local calendar day reaches `ACC_MODEL_CALLS_PER_DAY`, the call is refused with a message that the limit resets at midnight. The counter resets when the date changes.
- Concurrency: at most `ACC_MODEL_MAX_CONCURRENT` calls per category run at once; others wait.
- Counts: calls, failures and bytes sent per category, saved in `models-usage.json` in the data folder. If a write fails the counts stay in memory and the cap still holds until restart.
- Health: the last outcome per category, shown on the Models screen as `ok`, `failed` or `not-tested` (`No call since ERZA started.`). A Test sets it too.
- Activity log: `Meter` collects calls and writes one audit row per category, provider, adapter, host and outcome for each window of `ACC_MODEL_ACTIVITY_WINDOW_MS`, with the number of calls, bytes sent and total milliseconds. It never records what a call carried. Settings changes, tests and consent are logged by `models/routes.ts` with settings and host only.
- The gateway also applies the per-call timeout, reads the file to send (checking the MIME type against `accepts` and the size against `ACC_MODEL_MAX_FILE_BYTES`), adds the `Authorization: Bearer` header when a key exists and removes the key from error messages (`hideKey`).

Meaning-search lane priority is not part of the meter; it is in the knowledge feature (see [Knowledge and search](knowledge-search.md)).

## API providers

`ApiProviders` in `api-providers/service.ts` is the single place where providers, keys and what they serve live.

| Part | File | What it does |
| --- | --- | --- |
| Registry | `api-providers/registry.ts` | Providers the person added, in `api-providers.json` in the data folder: label, protocol, base URL, key reference, notes, and consent per host. At most `ACC_PROVIDER_LIMIT`. An unreadable file is quarantined; an entry that no longer validates is dropped. |
| Key vault | `api-providers/vault.ts` | Keys kept on this PC in `api-provider-keys.json`, encrypted with Windows data protection for the current user through PowerShell. Available on Windows only. Plain text lives in memory for `ACC_PROVIDER_KEY_CACHE_MS`. |
| Presets | `api-providers/presets.json`, loaded by `service.ts` | Starting points with a label, protocol, base URL, key variable and links. The file path can be changed with `ACC_PROVIDER_PRESETS_FILE`. |
| Discovery | `api-providers/discovery.ts` | Lists the models a provider serves and caches them for `ACC_PROVIDER_MODELS_CACHE_MS`. |
| Local detection | `api-providers/local.ts` | Asks loopback addresses only, with no key, which servers are running and what they hold. |
| Pull | `api-providers/pull.ts` | Downloads a model into a local Ollama. |
| Routes | `api-providers/routes.ts` | The HTTP surface. |

Presets in the file: Ollama, LM Studio and a whisper.cpp server on this computer, and Hugging Face, OpenRouter, DeepInfra, NVIDIA NIM, Groq, Together, Mistral, OpenAI, Google Gemini (its OpenAI-compatible endpoint) and Anthropic. Protocols come from `PROVIDER_PROTOCOLS`: `openai-compatible`, `ollama`, `whisper-cpp`, `anthropic-compatible`.

### Keys

A provider's key is one of three kinds (`ProviderKey`): none, the name of an environment variable, or stored. The key is looked up when a call is made (`ApiProviders.key`), so a changed variable or a replaced key takes effect without a restart. A stored key is set only with `PUT /api/providers/:id/key`, never in the provider body, and no API returns it. When data protection is not available (not Windows), storing is refused and the person is told to use an environment variable. Provider validation rejects a base URL with a user name, password or query.

### Discovery and local detection

- Model lists: `GET {base}/models` for OpenAI-compatible providers (`data[].id`), `GET /api/tags` for Ollama (`models[].name`), `GET /v1/models` with the `anthropic-version` header for Anthropic-compatible providers (version from `ACC_PROVIDER_ANTHROPIC_VERSION`), and none for whisper.cpp. Timeouts: `ACC_PROVIDER_PROBE_TIMEOUT_MS`; at most `ACC_PROVIDER_MODEL_LIMIT` ids.
- `detectLocal` checks the person's own local providers first, then the usual address of each local preset that none of them covers, with `ACC_PROVIDER_DETECT_TIMEOUT_MS`. For Ollama it also reads size and capabilities from `/api/tags`.
- `GET /api/providers/local?protocols=` returns what answers.

### Downloading models

`ModelPuller` runs one download at a time through Ollama's `POST /api/pull`, reading its streamed progress lines. It accepts only an Ollama provider on this computer, and a name that looks like an Ollama library name or a Hugging Face GGUF repository (`hf.co/user/repo`). A download that shows no progress for `ACC_MODEL_PULL_IDLE_MS` is stopped. The Activity log records the model name, size and outcome. Routes are `POST`, `GET` and `DELETE /api/providers/:id/pull`.

### Provider routes

| Route | Purpose |
| --- | --- |
| `GET /api/providers` | Providers, presets and whether stored keys are available. Typed-in or environment-supplied addresses are also listed, read-only, with the categories using them. |
| `POST /api/providers`, `PUT` and `DELETE /api/providers/:id` | Add, change, remove. Removal is refused while a category or an agent profile still uses the provider. |
| `PUT` and `DELETE /api/providers/:id/key` | Store or delete a key. |
| `POST /api/providers/:id/consent`, `/revoke`, `/test` | Consent for cloud hosts and a test that lists models. |
| `GET /api/providers/local` | Detect servers on this computer. |
| `GET /api/providers/:id/models` | Model list, `?refresh=1` to ask again. |

Model routes in `models/routes.ts`: `GET /api/models`, `PUT /api/models/:category`, `POST /api/models/:category/test`, `.../consent` and `.../revoke`. The response lists, per category, the allowed adapters, effective settings, which fields were saved, cloud flag and host, what it sends, consent, key presence, readiness and problem, health and usage, plus the global limits.

## Supervising local services

The supervisor is generic: it starts any program named in config, not only Ollama or whisper.cpp. It lives in `lifecycle/supervisor.ts`; `lifecycle/local.ts` is a different thing (it re-exports the parts of the lifecycle feature the CLI may run while the bridge is stopped: checks, backup and restore, and autostart, and starts no service).

Configuration (`managedServices` in `server/src/shared/config.ts`):

| Variable | Meaning |
| --- | --- |
| `ACC_SERVICES` | Comma list of service names. |
| `ACC_SERVICE_<NAME>_CMD` | Program to start. Required for each name. |
| `ACC_SERVICE_<NAME>_ARGS` | Arguments; double quotes group an argument with spaces. |
| `ACC_SERVICE_<NAME>_CWD` | Working folder, optional. |
| `ACC_SERVICE_<NAME>_HEALTH_URL` | An `http` address that answers once the service is up. Required. |
| `ACC_SERVICE_START_TIMEOUT_MS`, `ACC_SERVICE_HEALTH_POLL_MS`, `ACC_SERVICE_BACKOFF_MS`, `ACC_SERVICE_BACKOFF_MAX_MS`, `ACC_SERVICE_RESTART_LIMIT` | Timing for all services together. |

Behaviour of `Supervisor` (started from `main.ts`):

1. For each service, if the health URL already answers, the state is `external` and ERZA leaves it alone. Any HTTP status below 500 counts as answering.
2. Otherwise it spawns the command without a window and polls the health URL until it answers (`up`) or the start timeout passes (`slow`: ERZA keeps the process and starts anyway).
3. When a service it started exits, it restarts after a delay that doubles each time up to the maximum. After more than the restart limit crashes in a row it gives up (`gave-up`) and points to `npm run erza -- doctor`. A successful start resets the count.
4. On exit of the bridge it stops only the processes it started, with `killTree`. A service in the `external` state is never stopped.

Nothing in the supervisor is specific to a model server: it only knows the services named in `ACC_SERVICES`, and a model server that is not named there is not supervised. Without the bridge, the checks read the saved model settings through `savedModelTargets` in `lifecycle/probes.ts`; a category on a registry provider is left to the bridge's own check.

## Voice

`voiceRoutes` in `features/voice/routes.ts` serves `POST /api/voice/transcribe`, used by voice input.

- It needs a transcription service; without one it answers 503 "Set up transcription in Models."
- The `Content-Type` must be one of `ACC_VOICE_ACCEPTS` and also accepted by the transcription service, otherwise 415. The body is limited to `ACC_VOICE_MAX_BYTES`.
- The recording is written to `ACC_VOICE_TEMP_DIR` (by default a `voice` folder in the data dir), sent through the normal transcription path (so metering and consent apply), and deleted in a `finally`. Leftovers from a crash are removed at start (`cleanupOnStart`).
- The reply is `{ text, segments, language }`. The Activity log keeps the size, the audio length and the time taken, never the words.

## The assistant and the chat model

The quick assistant (`features/assistant`, mounted from `app.ts` with the dependencies of `assistant-context.ts`) uses `ModelServices.chat()`. Without a chat model, `POST /api/assistant/route` answers 409 asking for one.

- `decide` asks the chat model for a route (answer, start a session, open a skill, schedule or screen) with a confidence and a target from a list the server supplies. A reply that fails, is invalid, or is below `ACC_ASSISTANT_THRESHOLD` becomes a clarifying question instead of an action.
- When `ModelServices.decisions()` is ready, `router.ts` first asks it typed questions (`typed.ts`): a choice for the route, and per kind of target a noul (is one named) and a choice (which). An answer at or above `ACC_DECISIONS_THRESHOLD` is used and the Chat model is not asked to route; an error, a timeout, a low probability or no usable target falls back to `decide`. The decision carries `decidedBy` and `typedSkipped`, the Activity log row names the deciding model, and the proposal card says which model decided. Skill suggestions for a new task use the same model (`skills/intent/typed.ts`): one noul per candidate skill, marked Suggested at or above the threshold, else the Chat model and word matching as before. Approvals, risk flags and the danger floor never use it.
- For an answer, `answer.ts` sends the request with grounding: the person's memory unless withheld, and knowledge passages found with `KnowledgeRetrieval` (one project) or `KnowledgeEverything` (all projects, limited by `ACC_ASSISTANT_KNOWLEDGE_HITS`). Passages are fenced as untrusted data, and the reply must follow a JSON schema that lists its sources.
- Acting is never done by the model. A route that would start something becomes a proposal that the person confirms or rejects (`/api/assistant/proposals/:id/confirm` and `/reject`); a session starts with the runtime from `ACC_ASSISTANT_PROVIDER` or the first available runtime. The Activity log records a hash of the request, not its text.
- Timeouts and sizes: `ACC_ASSISTANT_TIMEOUT_MS`, `ACC_ASSISTANT_ANSWER_TIMEOUT_MS`, `ACC_ASSISTANT_ROUTE_MAX_TOKENS`, `ACC_ASSISTANT_ANSWER_MAX_TOKENS`, `ACC_ASSISTANT_TEXT_CHARS`.

Other users of the chat model: skill suggestions (`skills/intent`), memory proposals (`memory/proposer.ts`), skill merge and skill grow, answers over documents (`documents/service.ts`), and the doc drafts and weekly reports of the kit numbers (`kit-numbers/drafts.ts`, `kit-numbers/weekly.ts`). The web side of the assistant is covered in [Web app](web-app.md).
