# Models

The agents your work goes to, and the AI models behind search, recordings, scans and quick questions. One on this computer keeps your data here; one online waits for your OK before anything is sent.

**Agents** comes first: the agents ERZA hands your chats to, each checked before it is called ready, with **Add agent**, **Chat**, edit and **Check again** ([Agents](agents.md) explains it). Then the four service cards, your providers and **Download a model**.

## The four categories

| Card | Technical name | Used for | Adapters |
|---|---|---|---|
| Search by meaning | Embeddings | Knowledge search across languages, skill suggestions | OpenAI-compatible, Ollama |
| Recordings to text | Transcription | Voice input, transcripts of audio and video | OpenAI-compatible, whisper.cpp |
| Text from scans | OCR | Scanned PDFs, photos, images | OpenAI-compatible, Ollama (vision model) |
| Quick assistant | Chat | Ask ERZA, memory proposals, skill suggestions by intent, merging skills | OpenAI-compatible, Ollama |

## What each card shows

Under its one-line purpose, a card says where it runs and today's calls, then **Served by** the provider and model it uses. **Switch to** lists the models of every provider that fits this service and has listed its models, so you can change model or provider in place; the card's state and test follow the change. The full settings stay folded under **Settings**.

## Providers

A provider is typed in once and then used for any category it serves. Presets:

| Preset | Where | Key |
|---|---|---|
| Ollama on this computer | `http://127.0.0.1:11434` | none |
| LM Studio on this computer | `http://localhost:1234/v1` | none |
| Jan on this computer | `http://127.0.0.1:1337/v1` (start the Local API Server in Jan first) | none, unless you set one in Jan |
| whisper.cpp server on this computer | `http://127.0.0.1:8080` | none |
| Hugging Face Inference Providers | `https://router.huggingface.co/v1` | `HF_TOKEN`, a fine-grained token allowed to make calls to Inference Providers |
| OpenRouter, DeepInfra, NVIDIA NIM, Groq, Together AI, Mistral, OpenAI, Google Gemini, xAI (Grok) | cloud | from an environment variable, or stored on this PC (`XAI_API_KEY` for xAI) |
| Anthropic | cloud | for agent profiles only |

## Model catalog

Under the providers, a read-only list of the models ERZA knows. For Google Gemini and xAI, ERZA also asks the vendor's own models list when the key variable is set (`GEMINI_API_KEY`, `XAI_API_KEY` by default), so models newer than ERZA's catalog appear, marked as discovered; without the key it says so and shows the catalog only. Each entry has: where each runs, context size, tool calling, images, caching, the effort levels in the provider's own words, price per million tokens, and a link to the vendor's page. A blank means unknown, never zero; an unknown price is never shown as free. Models a provider lists when you test it are added with source `discovered` and nothing guessed.

ERZA ships a starter list (not yet re-checked against the vendors, so "not re-checked"). To add or correct models, write a JSON list in `model-catalog.json` in the data folder; an entry with the same provider and id replaces the shipped one. A file that does not parse is ignored and the screen says so. ERZA's effort levels `light`, `standard` and `deep` are mapped to the nearest level a model supports, and the mapping is noted.

## Common tasks

### Add Ollama and use it for search by meaning

1. Press **Add provider**, pick "Ollama on this computer" under **Start from a known provider**, and press **Add provider**.
2. In its row, press **Test it**. It asks once for the models it serves; nothing of yours is sent.
3. Under **Use it for**, pick **Search by meaning** and press **Use it**.
4. On the card, open **Settings**, choose the **Model** and fill in **Dimensions** (the vector size of that model, or less), then **Save**.
5. Press **Test it** on the card.

[Know-how](../know-how.md#set-up-local-models-with-ollama-and-whispercpp) has the full recipe with whisper.cpp.

### An address from ERZA's settings

A service set with model variables (in the `.env` file or the environment ERZA starts with) shows as a provider marked **From ERZA's settings**, with where it is set. It works as it is, but can only be changed there. **Manage it here** adds a provider with the same address and key variable and points the services that used it at that provider. The `.env` file is not touched: **Use environment defaults** on a card goes back to it. A service elsewhere asks for your consent again. An address typed straight into an agent is changed in [Agents](agents.md) at the top of this screen.

### Download a model

With Ollama on this computer added as a provider (the panel offers to add it), type a name and press **Download**: an Ollama library name such as `qwen3:8b`, or a Hugging Face repository holding GGUF files as `hf.co/user/repository`, optionally with a quantization such as `:Q4_K_M`. The progress line shows what Ollama is doing and how much of the size it has reported is done; models are often several gigabytes. **Cancel** stops it; parts already downloaded stay in Ollama. When it finishes, the model shows in the model lists here and on Agents.

One download at a time, only into an Ollama whose address is this computer, only names of that shape, and never from your phone. Activity notes the name and size. LM Studio downloads its models itself, from its Discover tab; the panel links to how.

### Set a cloud provider's key

Under **Key**, choose **Read from an environment variable** and type only the variable's name, or **Stored on this PC**, then **Store a key**. A stored key is encrypted with Windows for your user account and never shown again. Any program running as you could decrypt it, as with an environment variable.

### Give consent for a cloud host

A service whose host is not this computer shows **Needs your OK**. Press **Give consent** (or **I agree** on a card, which lists what would leave your computer). **Withdraw consent** undoes it. Consent is per host, and asked again when the address moves to another host. A test is refused before consent, because a test sends your key.

### Turn a service off or reset it

Untick **Use this service**. **Use environment defaults** resets a card to the model settings from your environment ([Configuration](../configuration.md#models-providers-and-voice)).

## Limits and usage

Each call: up to 25 MB, 2 minutes, 2 at once, 2,000 a day per service (all configurable). Each card shows today's calls. Every call is noted in [Activity](activity.md) with its category, host, size, time and outcome, never its content.

## What the states mean

| Word | Meaning |
|---|---|
| Working | The last test answered. |
| Failed | The last test failed; the error is shown. |
| Not tested | Set up, not tested yet. |
| Not set up | No service for this category. |
| Needs your OK | A cloud host waiting for your consent; nothing is sent until then. |
| Not in use | Set up but not usable; the reason is shown. |
| From ERZA's settings | The address comes from model variables; **Manage it here** makes it a provider. |
| Typed where it is used | The address was typed on a card or an agent, not chosen from providers. |
| Key missing, Key from …, … is not set, Key stored on this PC | Where the key comes from, and whether it is there. |

Local means the host is `localhost` or `127.x`. Everything else counts as cloud. All provider and model changes are refused from your phone.

A provider whose protocol cannot serve a service is not offered for it and is refused if asked: Anthropic-compatible providers cannot serve embeddings or transcription, since Anthropic has no such endpoint. A service already set that way shows as not ready and sends nothing.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_MODEL`, `ACC_MODEL_CATALOG_USER_FILE`.
