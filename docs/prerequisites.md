# Prerequisites

ERZA is built and tested on Windows 11. It drives the agent runtimes you already have; it does not bring its own.

## Required

| What | Version | Why ERZA needs it | Check it |
|---|---|---|---|
| Node.js | 22.18 or newer | Runs ERZA itself. TypeScript runs directly, with no build step for the server. | `node --version` |
| PowerShell | 7.x preferred (`pwsh`); Windows PowerShell 5.1 works | Runs the Agent Harness Kit's `workflow.ps1` for software projects, and ERZA's own scripts. | `pwsh --version`, or `powershell -Command $PSVersionTable.PSVersion` |
| Git | any recent; 2.38 or newer to merge a separate copy that needs a merge commit | Reads repository state, and makes separate copies (worktrees) for chats. | `git --version` |
| Claude Code **or** Codex, signed in | current | Does the agent work. ERZA starts chats in them; it has no agent of its own. | `claude --version` / `codex --version` |

You need at least one runtime. To sign in, run `claude` once in a terminal (or set `ANTHROPIC_API_KEY`), or run `codex login`. When the `claude` or `codex` command is not on your PATH, ERZA uses the copy bundled with its SDK.

ERZA uses PowerShell 7 when `pwsh` is on your PATH and falls back to the Windows PowerShell 5.1 that ships with Windows; `ACC_PWSH` picks one explicitly. Windows PowerShell blocks script files by default, so ERZA allows the kit's own scripts for that one process only; a policy set by your organisation still applies.

A general project (research, planning, writing) needs neither PowerShell nor Git. Software projects with the Agent Harness Kit need both. The kit itself comes with ERZA (in `vendor/agent-harness-kit`); there is nothing separate to download.

## Optional

| What | What it unlocks | Where to set it up |
|---|---|---|
| [Ollama](https://ollama.com) | Local models on your computer: search your documents **by meaning** (embeddings), read scans and photos (OCR with a vision model), the quick assistant **Ask ERZA** (chat), and agent profiles on a local model. Nothing leaves your computer. | **Models**, preset "Ollama on this computer" |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) server | Recordings to text: voice input in Chats, transcripts of audio and video files in Knowledge, the `transcribe_file` tool. | **Models**, preset "whisper.cpp server on this computer" |
| [Tailscale](https://tailscale.com) | Follow chats and answer approvals from your phone, over your own private network. | [Know-how: phone access](know-how.md#use-erza-from-your-phone) |
| [Docker](https://docs.docker.com/get-started/get-docker/) | A throw-away container for the commands of unattended runs that write, and for the shell of Gemini CLI inside its sandbox. ERZA never starts Docker or pulls the image; `npm run erza -- doctor` checks both. | `ACC_EXECUTOR_SANDBOX=docker` in `.env`; see [Executor](technical/executor.md) |
| Gemini CLI, Grok Build, Antigravity CLI | More runtimes for chats, offered when installed and signed in. | [Agents](screens/agents.md) |
| An ACP agent | Any agent that speaks the Agent Client Protocol, as a chat runtime or team member. | [Agents](screens/agents.md) |
| A cloud model provider | OpenRouter, OpenAI, Groq, Mistral, Gemini and others, for the same model categories as Ollama. ERZA asks for your consent before it sends anything. | **Models**, **Add provider** |

### For documents

These are used by **Ask documents** on Knowledge. Without Docling, PDF and Office files are listed as not readable; md and txt files still work.

| What | What it unlocks | Install it |
|---|---|---|
| Docling | Reads PDF, Word, Excel, PowerPoint, HTML and scanned files, with their pages and headings. About 1.3 GB. | `uv tool install docling` (Python 3.12 through [uv](https://docs.astral.sh/uv/)), or set `ACC_DOCUMENTS_DOCLING` to its command. |
| The bge-m3 model in Ollama | Search by meaning over the documents, in Arabic and English. About 1.2 GB. | `ollama pull bge-m3`. ERZA uses it at Ollama's usual address by default; `ACC_DOCUMENTS_EMBED_MODEL` and `ACC_DOCUMENTS_EMBED_URL` change that. |
| pdftotext | Reads a PDF's own text, to check and repair the Arabic Docling breaks. Without it, Docling's text is used as it is. ERZA finds it on PATH or inside Git for Windows. | Install Git for Windows, or set `ACC_DOCUMENTS_PDFTOTEXT`. |
| A reranker model | Re-orders the best results. Off by default. With `ACC_DOCUMENTS_RERANK=1` it is downloaded on first use into ERZA's models folder (`ACC_DOCUMENTS_MODELS_DIR`), about 0.6 to 1.7 GB depending on its precision. | `ACC_DOCUMENTS_RERANK=1`; `ACC_DOCUMENTS_RERANK_MODEL` picks another model. |

[Documents benchmark](documents-benchmark.md) shows what each part adds. The **Kit numbers** tab reads chat cost with ccusage, which comes with ERZA as an npm dependency; `npm install` is all it needs.

## Check everything at once

```powershell
npm run erza -- doctor
```

The doctor checks each item above that applies to you, one line each (PASS, WARN, FAIL or SKIP), and says how to fix what is missing. `npm run setup` runs the same prerequisite checks when you install.
