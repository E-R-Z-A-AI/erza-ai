# Know-how

Practical recipes. Each one says what you need, then the steps.

## Set up local models with Ollama and whisper.cpp

With these two, search by meaning, reading scans, the quick assistant and voice input all run on your computer. Nothing leaves it, and no consent is needed.

**You need:** [Ollama](https://ollama.com) and a [whisper.cpp](https://github.com/ggml-org/whisper.cpp) build with `whisper-server`.

### Ollama: search by meaning, OCR and chat

1. Install Ollama and pull the models you want. ERZA's own benchmarks used `qwen3-embedding:0.6b` for embeddings:

```powershell
ollama pull qwen3-embedding:0.6b
```

For OCR, pull a vision model; for the quick assistant, a chat model. Any model Ollama serves works.

2. In ERZA open **Models**, press **Add provider**, pick "Ollama on this computer", and press **Add provider**.
3. Press **Test it** in the provider row. It lists the models Ollama serves.
4. Under **Use it for**, pick **Search by meaning** and press **Use it**. On the card, open **Settings**, choose the model, set **Dimensions** (1024 for `qwen3-embedding:0.6b`, or less), **Save**, and press **Test it**.
5. Do the same for **Text from scans** (a vision model) and **Quick assistant** (a chat model) if you want them.

The first call to a large model can be slow while Ollama loads it. ERZA starts Ollama if it is installed but not running, loads the chat model when it starts and when you change it, and keeps it loaded for `ACC_MODEL_CHAT_KEEP_ALIVE` (30 minutes; `-1` keeps it loaded). `ACC_MODEL_CHAT_PREWARM=0` turns this off.

### whisper.cpp: recordings to text

1. Download a whisper model file and start the server:

```powershell
whisper-server -m <path to a ggml model file>
```

It listens on port 8080 by default, which is what ERZA's preset expects.

2. In **Models**, **Add provider**, pick "whisper.cpp server on this computer", **Add provider**, **Test it**.
3. **Use it for** **Recordings to text**, then **Test it** on the card. Add a short recording of your own as **Test sample** to test real transcription.

Now the microphone in Chats works, and Knowledge reads audio and video files.

**Speed.** ERZA only talks to the whisper.cpp server over HTTP. A whisper.cpp build that uses your graphics card is much faster for a long recording, and ERZA needs no setting for it; build or download that variant of whisper.cpp and start it the same way. ERZA does not detect or configure the GPU.

**Hear answers (optional).** Without anything, answers are read with your browser's voice. For a local voice, download [Piper](https://github.com/rhasspy/piper) and a voice file for each language, then set `ACC_VOICE_TTS_BIN`, `ACC_VOICE_TTS_VOICE_AR` and `ACC_VOICE_TTS_VOICE_EN` in `.env`. `ACC_VOICE_TTS_SAY` tells the Arabic voice how to say an English word it cannot read. See [Configuration](configuration.md#models-providers-and-voice).

### Start them with ERZA

`npm start` can start and watch whisper.cpp for you. Name it in `ACC_SERVICES` and say how to run it, in your `.env`:

```
ACC_SERVICES=whisper
ACC_SERVICE_WHISPER_CMD=C:\tools\whisper.cpp\whisper-server.exe
ACC_SERVICE_WHISPER_ARGS=-m "C:\tools\whisper.cpp\models\ggml-base.bin" --host 127.0.0.1 --port 8080 --convert
ACC_SERVICE_WHISPER_HEALTH_URL=http://127.0.0.1:8080
```

ERZA starts it unless something already answers at the health address, restarts it after a crash (up to five times in a row), and stops it when ERZA stops. ERZA does not start Ollama, which runs as its own app; `npm run erza -- doctor` checks that Ollama answers and has the models you configured.

You can also set the model services themselves in `.env` instead of clicking. `.env.example` in the ERZA folder has examples, and [Configuration](configuration.md#models-providers-and-voice) lists every setting.

## Use a local model as an agent

A model on your own computer can do the work in a chat, with nothing leaving it, as long as it can call tools.

**You need:** [Ollama](https://ollama.com/download) 0.13.3 or later, or [LM Studio](https://lmstudio.ai/download) with its server on (`lms server start`), and a model that handles tool calls.

1. Get a model. In ERZA, **Models** → **Download a model** takes an Ollama name such as `qwen3:8b` (or use `ollama pull qwen3:8b`). In LM Studio, download it from its Discover tab.
2. Open **Agents** → **Add an agent** → **A model on this computer**. ERZA lists what Ollama and LM Studio have, with sizes and whether Ollama says the model can use tools.
3. Pick the model, keep or change its name, and press **Test it**. **Calls tools** means it called a test tool when asked.
4. **Save agent**, then **Start a chat with it**.

Why the test matters: the agent runs as Codex, which talks to a custom provider only through the OpenAI Responses API and does all its work through tool calls. A model that only chats fails as an agent, and many small models that pass the test still struggle with real work; Ollama recommends a context window of at least 64k tokens for Codex ([docs.ollama.com/integrations/codex](https://docs.ollama.com/integrations/codex)).

## Use a Hugging Face model

There are three routes; pick by where the model should run.

**Online, through Hugging Face's Inference Providers.** Nothing to download; requests go to Hugging Face and the provider it routes to.

1. Create a fine-grained token with permission to make calls to Inference Providers ([huggingface.co/settings/tokens](https://huggingface.co/settings/tokens)) and put it in `HF_TOKEN` in ERZA's `.env`, then restart ERZA.
2. **Agents** → **Add an agent** → **A model from a service** → **Hugging Face Inference Providers** → **Add**, then **Give consent**.
3. Pick a model from its list. A model id may end in `:cheapest`, `:fastest` or a provider's name, such as `openai/gpt-oss-120b:groq`. **Test it**, **Save agent**.

The router is OpenAI-compatible at `https://router.huggingface.co/v1`, lists its models at `/v1/models`, and offers the Responses API in beta ([huggingface.co/docs/inference-providers](https://huggingface.co/docs/inference-providers/index)). The same provider also serves the Quick assistant on **Models**.

**On this computer, with Ollama.** Ollama runs a GGUF repository from Hugging Face by its name, `hf.co/{user}/{repository}`, with an optional quantization tag such as `:Q4_K_M`; without one it takes `Q4_K_M` when the repository has it ([huggingface.co/docs/hub/ollama](https://huggingface.co/docs/hub/ollama)). Type that name into **Models** → **Download a model**, then add it as **A model on this computer**.

**On this computer, with LM Studio.** LM Studio's Discover tab downloads models from Hugging Face; you can paste a repository's address into its search ([lmstudio.ai/docs/app/basics/download-model](https://lmstudio.ai/docs/app/basics/download-model)). Then add it as **A model on this computer**.

## Search in Arabic and English

Word search works for both languages from the start. ERZA treats Arabic spelling variants as the same word: hamza forms (أ إ آ ء ؤ ئ), alef maqsura and yaa, taa marbuta and haa, diacritics, tatweel and Arabic-Indic digits, and it ignores the article "ال" when ranking. Arabic and English words are matched separately.

To find Arabic passages with an English question (or the other way round), set up search by meaning with a multilingual embedding model (see above). Then the **Knowledge** status says **Search by meaning on**, and results found across languages say **Matched by meaning**.

Some embedding models expect an instruction before each query. Set it with `ACC_MODEL_EMBEDDINGS_QUERY_PREFIX` (a literal `\n` is a newline). Changing the embeddings model or its dimensions makes Knowledge rebuild its index.

Skill suggestions and Ask ERZA also understand Arabic: the chat model reads the meaning, and a task not written in Latin script is restated in English to find skills.

## A daily brief every morning

**You need:** a project, and a runtime signed in.

1. Open **Schedules** and press **New schedule**.
2. **Project**: the project to brief on. **Title**: "Daily brief". **Prompt**, for example: "Read what changed in this folder since yesterday and write a five-line brief: what changed, what is blocked, what needs me."
3. Keep the most restrictive **Mode** (Claude Code **Plan only** or Codex **Read-only sandbox**).
4. **When**: **At a time of day**, for example 07:30, on your working days.
5. **Create schedule**, then **Run it now**. When the run passes, press **Turn it on**.
6. Each morning, open the schedule and read the run under **Run history**, or press **Notify me** on Home to be told when it is ready.

ERZA must be open at that time. A run missed by less than two hours runs once when ERZA starts; to make that likely, turn on `npm run erza -- autostart on`.

For a brief you check before sending, use the **Daily brief** panel on the Dashboard instead: **Prepare today's brief** writes the prompt into the chat box for you to edit and send.

## Work in a separate git copy

Use this when you want to try something without touching your checkout.

1. In **Chats**, **New chat**, **Options**, tick **Work in a separate copy (git worktree)**.
2. Send the task. The agent works on a new branch `erza/…` in a folder in ERZA's data folder.
3. When it is done, its Inbox line **Review changes** opens the chat with **Changes kept apart from your project** beside it.
4. **Merge into …** to bring it into your branch, **Keep them on a branch only** to decide later in git, or **Discard**.

Commit or stash your own changes first: merging is refused while your checkout has uncommitted changes. Uncommitted changes are also not copied into a new copy. Merging needs git 2.38 or newer when a merge commit is needed.

## Merge duplicate skills

When you collect skills from several places, near copies pile up.

1. Set up a chat model on **Models** (Quick assistant). The source skills are sent to it.
2. Open **Packs**, then **Overlaps**.
3. Pick a group and press **Merge into one improved skill**.
4. Read the draft: what it kept, what it dropped, and the conflicts it names. Edit the **Name** and the **SKILL.md**.
5. Press **Save as a new skill**.
6. On **Skills**, turn the new skill on for your projects and turn the old copies off.

The originals are never changed or deleted.

## Make a pack from a Git repository

When a set of skills you want is in a public repository that ERZA does not ship as a pack.

1. Open **Packs** and press **Add a pack**. Keep **From a Git repository**.
2. Paste the https link of the repository. Add a branch, tag or commit if you want one; otherwise the default branch is used. Press **Look at it**.
3. Read the version and the licence. A plain warning shows when a picked skill states no licence. Tick the skills you want and press **Next**.
4. Name the pack and press **Save and download**. ERZA saves the pack at that exact commit and downloads only the picked folders.
5. Read **Check what you are adding** and press **Add these skills**.

The pack shows **Yours** on Packs. Press **Check for a newer version** to see what changed in each skill before you move it to the new commit. Private repositories and links that hold a user name or token are refused: ERZA does not handle credentials. For skills already on this computer, choose **Skills in a folder on this PC** in step 1 instead.

## Use ERZA from your phone

Off by default. ERZA keeps listening only on your computer; your own [Tailscale](https://tailscale.com) network carries the traffic.

1. Install Tailscale on the computer and the phone, and sign both in to the same tailnet. ERZA installs nothing.
2. On the computer run `tailscale serve --bg 4517` (your port). **Never use `tailscale funnel`**: that publishes the page to the whole internet. ERZA refuses Funnel traffic.
3. Add to your `.env`, using the exact name from `tailscale serve status`:

```
ACC_REMOTE_HOSTS=mybox.tailnet-name.ts.net
ACC_REMOTE_USERS=you@example.com
```

4. Restart ERZA. Home shows "Remote access: on for …".
5. Pair the phone: open ERZA on the computer and pair the phone from Settings. It shows a one-time link for the first name in `ACC_REMOTE_HOSTS`. Open that link on the phone within two minutes; the phone then stays paired for a week (`ACC_BROWSER_SESSION_HOURS`). Opening the address without pairing only shows how to pair.

`ACC_REMOTE_USERS` limits access to your own Tailscale login; without it, anyone your tailnet admits gets in. From the phone you can follow chats, continue or cancel them, search documents, and allow or deny their tool calls. Changes that widen what agents may do are refused remotely; see [Security](security.md#phone-access).

To turn it off: `tailscale serve reset`, and remove `ACC_REMOTE_HOSTS`. Either alone closes the route.

## Back up and restore

```powershell
npm run erza -- backup
npm run erza -- backup --out D:\backups\erza
```

`backup` copies ERZA's data folder (registered projects, chat history, memory, schedules, settings, protected keys and the Activity log) into a dated folder with a `manifest.json`. Knowledge indexes are left out because they rebuild; add `--full` to keep them. Without `--out`, backups go beside the data folder, and the newest 10 are kept. Your project folders are not part of it; back them up as you normally do.

To bring a backup back, stop ERZA first, then:

```powershell
npm run erza -- restore D:\backups\erza\<backup folder>
```

The data it replaces is kept as `erza-before-restore-<date>` in the backup folder, so a restore can be undone.

Your memory is plain markdown under `memory` in the data folder, so you can also keep it in your own notes or version control.
