<p align="center"><img src="docs/assets/banner.webp" alt="ERZA: your personal AI agent, on your own machine" width="100%"></p>

<h3 align="center">Your personal AI agent, on your own machine.</h3>

<p align="center">
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
  <img alt="Platform: Windows 11" src="https://img.shields.io/badge/platform-Windows%2011-informational">
  <img alt="Node.js 22.18 or newer" src="https://img.shields.io/badge/node-%E2%89%A522.18-informational">
</p>

<p align="center">
  <a href="#download">Download</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/getting-started.md">Getting started</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="#contact">Website</a>
</p>

---

ERZA turns the AI agents you already use into one personal workspace on your computer. Your profile, your memory, your skills and your tools go into every session, the work is checked when it finishes, and nothing risky happens without your OK.

ERZA does not bring its own model. It drives the agent runtimes you already have: **Claude Code** (through the Claude Agent SDK), **Codex** (through its app-server), **Gemini CLI**, **Grok Build** and **Antigravity CLI** when they are installed, any **ACP agent**, and **local models through Ollama**. It runs on your machine, listens only on your machine, and sends nothing to a cloud service you have not agreed to.

<p align="center"><img src="docs/assets/home.webp" alt="The ERZA Home screen: a conversation with decision cards beside the ERZA portrait" width="100%"></p>

## Contents

- [Key features](#key-features)
- [Download](#download)
- [Quick start](#quick-start)
- [Build from source](#build-from-source)
- [Requirements](#requirements)
- [How it works](#how-it-works)
- [Security model](#security-model)
- [Documentation](#documentation)
- [Roadmap](#roadmap)
- [For teams and enterprises](#for-teams-and-enterprises)
- [Contributing](#contributing)
- [License](#license)
- [Contact](#contact)

## Key features

- **One place for every agent.** Start, watch, approve, cancel and continue Claude Code, Codex and ACP sessions side by side, and hand a conversation from one runtime to another.
- **Agents that know you.** Your profile, decisions and preferences reach every session, in every runtime. ERZA proposes new memories from finished sessions; you accept or reject them.
- **You stay in charge.** Each risky tool call waits for your decision, with a risk tier ERZA assigns itself. A few commands are refused in every mode. Work can happen in a separate git copy that you review before merging.
- **Your documents, searchable.** Search a project's notes, Office files, PDFs, scans and recordings by words and by meaning, in English and Arabic, with local models.
- **Workflows and schedules.** Build workflows from steps, run prompts on a schedule, and get a draft back for review. Unattended runs are default-deny.
- **Voice.** Speak a message with a local whisper.cpp server, have answers read aloud by a local Piper voice, or talk hands-free with Ask ERZA.
- **Proof, not promises.** Every finished session gets evidence (files, commands, secrets, size), and every change is written to a tamper-evident Activity log.

| | |
|---|---|
| ![Dashboard: the seven layers of your agent setup](docs/assets/dashboard.webp) | ![Knowledge: search a project's documents](docs/assets/knowledge.webp) |
| **Dashboard**: the seven layers of your setup, and what to fix next. | **Knowledge**: search notes, Office files and PDFs, with file and line. |
| ![Memory: your profile and remembered entries](docs/assets/memory.webp) | ![MCP: test, trust and turn on connections](docs/assets/mcp.webp) |
| **Memory**: who you are and what was decided, told to every session. | **MCP**: test, trust and turn on tools per project. |
| ![Skills: find skills and turn them on per project](docs/assets/skills.webp) | ![Guide: the user guide inside the app](docs/assets/guide.webp) |
| **Skills**: the skills on your machine, turned on per project. | **Guide**: this documentation, inside the app. |

Screenshots use sample projects.

### The seven layers

ERZA organises your agent setup as seven layers, and the **Dashboard** checks each one.

| Layer | What you get |
|---|---|
| **Identity** | A profile every session reads first. An agent can interview you to write it. |
| **Context** | Projects: git repositories, or plain folders for research and writing, with a description, goals and open items. |
| **Skills** | Every `SKILL.md` on your machine in one library, turned on per project, with suggestions that fit the task and ready-made packs. |
| **Memory** | Decisions, lessons, preferences and facts as plain markdown files, with proposals you accept or reject. |
| **Connections** | MCP servers from your runtimes and repositories: test, trust, turn on per project, and set a rule per tool. Model services for embeddings, transcription, OCR and chat, local or cloud. |
| **Verification** | Completion evidence for every session, and the built-in Agent Harness Kit's tasks, decisions, handoffs and verification gates for software repositories. |
| **Automations** | Schedules and workflows that run at a time of day or on an event, and leave a draft for you. |

## Download

Get the Windows installer from the [Releases](https://github.com/<owner>/erza/releases) page: **`ERZA-Setup-<version>.exe`**.

> [!NOTE]
> The installer is **not code-signed yet**. Windows SmartScreen shows "Windows protected your PC" the first time you run it. Choose **More info**, then **Run anyway**. Builds are produced by this repository's public [release workflow](.github/workflows/release.yml), so you can check exactly how each one was made. An unsigned build cannot update itself; install a newer release over it.

The installer bundles its own Node.js. You still need Git, PowerShell and at least one signed-in agent runtime (see [Requirements](#requirements)).

## Quick start

From source, in PowerShell:

```powershell
git clone https://github.com/<owner>/erza.git
cd erza
npm install
npm run setup
npm start
```

`npm run setup` checks the prerequisites and says how to install anything missing, creates your `.env` from `.env.example` (it never overwrites one you have), and builds the web app. `npm start` opens ERZA at `http://127.0.0.1:4517` through a one-time pairing link. Then follow the **Getting started** checklist on Home, or read [docs/getting-started.md](docs/getting-started.md).

If anything is off, run the doctor:

```powershell
npm run erza -- doctor
```

## Build from source

```powershell
npm install
npm run typecheck
npm test -- tests/unit       # unit tests
npm test                     # unit and integration tests
npm run build                # the web app
npm run desktop:package      # the Windows installer, in desktop/release
```

`npm run desktop:package` signs the installer when a certificate is set (`ACC_DESKTOP_SIGN_THUMBPRINT` or `ACC_DESKTOP_SIGN_CERT_FILE`) and builds an unsigned one otherwise. For development with hot reload, run `npm run dev`. More in [docs/development.md](docs/development.md).

## Requirements

| | What | Why |
|---|---|---|
| Required | **Windows 11** | The only platform ERZA is tested on today. |
| Required | **Node.js 22.18 or newer** | Runs ERZA when you build from source (the installer bundles it). |
| Required | **PowerShell** (7 preferred; the 5.1 that ships with Windows works) | Runs the Agent Harness Kit's scripts and ERZA's own. |
| Required | **Git** | Repository state and separate copies. |
| Required | **At least one agent runtime, signed in**: Claude Code, Codex, Gemini CLI, Grok Build or Antigravity CLI | Does the agent work. |
| Optional | **Ollama** | Local search by meaning, OCR, the quick assistant, local agents. |
| Optional | **whisper.cpp server** | Voice input and transcripts of recordings. |
| Optional | **Docker** | A sandbox for the commands of unattended runs that write. |
| Optional | **Tailscale** | Follow sessions and answer approvals from your phone. |

Details and checks: [docs/prerequisites.md](docs/prerequisites.md).

## How it works

```mermaid
flowchart LR
  you([You, in the browser]) -->|paired cookie, loopback only| bridge
  phone([Your phone]) -.->|tailscale serve, optional| bridge
  cli([npm run erza]) --> bridge
  subgraph machine [Your computer]
    bridge[ERZA bridge<br/>Node + Hono]
    data[(Data folder<br/>projects, sessions, memory,<br/>settings, Activity log)]
    projects[(Your project folders)]
    tools[ERZA tools<br/>MCP server]
    local[Local model services<br/>Ollama, whisper.cpp]
    bridge --- data
    bridge -->|reads, git, kit| projects
    bridge --> runtimes
    subgraph runtimes [Agent runtimes]
      claude[Claude Code<br/>Agent SDK]
      codex[Codex<br/>app-server]
      others[Gemini CLI, Grok Build,<br/>Antigravity CLI]
      acp[ACP agents]
    end
    runtimes -->|work in| projects
    runtimes --> tools
    runtimes --> mcp[Your MCP servers]
    tools --> bridge
    bridge --> local
  end
  bridge -.->|only after your consent| cloud[(Cloud model providers)]
```

The bridge is the only part with state. The web app talks to it with a cookie your browser gets by pairing; the command line and the ERZA tools server use the token it issues at start. Agents run inside their own runtimes and talk to their own services, as they always do. The code is organised by feature: `server/` (the bridge), `web/` (React app), `cli/`, `mcp-server/`, `desktop/` (the Windows shell and installer), `contracts/` (shared types) and `vendor/agent-harness-kit/` (the built-in kit). See the [architecture overview](docs/technical/architecture.md).

## Security model

- **Local by default.** ERZA listens on `127.0.0.1` only. The page never holds a token: a browser is paired once with a one-time code, a phone from Settings.
- **Consent before cloud.** A model service on another host gets nothing until you agree, per host.
- **Approvals with risk tiers.** Tools are tiered (reads, changes files, runs commands, network, external); unanswered requests are denied after 10 minutes. A few commands, such as wiping a disk, piping a download into a shell or reading ERZA's own token, are refused in every mode.
- **Unattended runs are default-deny.** Scheduled runs are read-only and deny every approval. A run that writes needs a Docker sandbox with no network.
- **Nothing runs unasked.** Repository MCP servers need your trust, changed tool lists need your approval, and skill scripts are never run.
- **A record you can check.** A hash-chained Activity log shows if an entry was changed or removed.

**Limits, honestly:** this is access control for a personal tool, not a security boundary. Agents run with your permissions inside their runtime's own sandbox, and any program running as you on the same computer can reach ERZA. Registering a repository means trusting its scripts. Read [docs/security.md](docs/security.md), and report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## Documentation

The same pages are in the app under **Guide**, and every screen has a **?** that opens its page.

- **Start here:** [Getting started](docs/getting-started.md) · [Prerequisites](docs/prerequisites.md) · [Concepts](docs/concepts.md) · [Know-how](docs/know-how.md)
- **Screens:** [Home](docs/screens/home.md) · [Dashboard](docs/screens/dashboard.md) · [Projects](docs/screens/projects.md) · [Memory](docs/screens/memory.md) · [Skills](docs/screens/skills.md) · [Schedules](docs/screens/schedules.md) · [MCP](docs/screens/mcp.md) · [Personas](docs/screens/personas.md) · [Models](docs/screens/models.md) · [Settings](docs/screens/settings.md)
- **Reference:** [Security](docs/security.md) · [Troubleshooting](docs/troubleshooting.md) · [Command line](docs/cli.md) · [Configuration](docs/configuration.md) · [Lifecycle](docs/lifecycle.md) · [Glossary](docs/glossary.md)
- **For developers:** [Development](docs/development.md) · [Architecture](docs/technical/architecture.md) · [Testing](docs/technical/testing.md)

## Roadmap

Direction, not dates:

- **Signed Windows releases** with automatic updates.
- **Linux and macOS** support (the code is mostly portable; it is not tested there yet).
- **More connectors and workflow steps**, built on the same approval and audit rules.
- **Richer memory and knowledge**: better proposals, and search across more kinds of files.
- **A more conversational Home**, with the ERZA assistant at the centre.

Ideas and requests are welcome in [issues](https://github.com/<owner>/erza/issues).

## For teams and enterprises

Tailored editions of ERZA are available on request for companies and larger organisations. They can include custom deployment, stronger security and governance controls (policies, audit, approvals and access control), features for teams, and dedicated support. They are offered separately and are not part of this repository.

Contact: [info@nourddin.me](mailto:info@nourddin.me)

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first, and follow the [Code of Conduct](CODE_OF_CONDUCT.md). Keep changes small and focused, one feature at a time.

## License

ERZA is licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE), and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party material in this repository.

## Contact

- Website: [nourddin.me](https://nourddin.me/)
- Email: [info@nourddin.me](mailto:info@nourddin.me)
- LinkedIn: [Noureddin Dheifallah](https://www.linkedin.com/in/noureddin-dheifallah-15265b405/)
