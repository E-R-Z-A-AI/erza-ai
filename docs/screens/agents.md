# Agents

What runs your chats. Agents are the first section of [Models](models.md); an old link to the agents screen opens Models. Personas, the agents with a job, have their own screen: [Personas](personas.md).

The assistants that do the work in a chat. Add one that runs a model on this computer, a model from an online service, or another agent program.

## What the screen shows

- The section opens with one sentence ("I hand your work to these. I only say ready when I have checked."; with nothing ready it says so), **Add agent**, and **Find an agent or model**, which filters both lists.
- **Built in** has one row per program installed here (**Claude Code**, **Codex**, and, when installed, **Gemini CLI**, **Grok Build** and **Antigravity CLI**): a round glyph with a status dot, its name, one line (how many agents, its chats, this month's cost where reported, the last use) and a status chip. **Manage** opens its models in place, one line each with **Chat**; the program's own default is marked **Default**. Built-in agents use that program's own sign-in and service and cannot be changed. A program that is not ready shows a panel under its row with the reason and **Check again**; ERZA never takes the key there, because an agent reads its key from the environment ERZA starts with.
- **Added by you** has one row per place your agents run: **On this computer**, **Online models**, **Agent programs**, each with how many models and how many are ready. **Manage** opens each agent as a line: its state, its name, the program and the model, where it runs ("stays on this computer", "leaves this computer" with the service's name, or, for another agent program, "it decides where your work goes"). **Chat** starts a new chat in the current project with that agent picked; the pencil edits it and the bin removes it. With none yet, one sentence says so.
- **Gemini CLI, Grok Build and Antigravity CLI** offer a read-only **Plan** mode and an **edit files** mode, and no mode that skips approvals, because a headless run cannot ask you. ERZA's limits for each are in [How ERZA keeps you safe](../security.md#codex-gemini-cli-grok-build-and-antigravity-cli). When you set `GEMINI_API_KEY` or `XAI_API_KEY` in the environment ERZA starts with, the model list also includes models the vendor serves that are newer than ERZA's catalog, marked as discovered. Settings turn each of these runtimes on or off.

## Common tasks

### Add an agent

Press **Add agent** and pick one of three:

**A model on this computer.** ERZA looks for Ollama and LM Studio running here (and any server on this computer you added on [Models](models.md)) and lists the models each one has, with their size and whether the server says the model can use tools. Models that only turn text into numbers for search are left out. Pick one, check its name, press **Test it**, then **Save agent**. ERZA adds the server to your providers if it is not there yet, and makes a Codex agent pointed at it. Nothing leaves this computer. If nothing is running, the screen shows the one command that starts it (`ollama serve`, `lms server start`) and where to get it. With Ollama running but no model, **Download one on the Models screen** scrolls down to [Download a model](models.md#download-a-model).

**A model from a service.** Choose a service you already added or a known one (Hugging Face Inference Providers, OpenRouter, Groq, Together AI, Mistral, OpenAI and others). For a known one, give the name of the environment variable that holds your key (Hugging Face suggests `HF_TOKEN`; **Get a key** opens the page that issues one) and press **Add**. If that variable is not set yet, the screen says so: set it where ERZA starts (for example in its `.env` file) and restart ERZA. An agent reads its key only from the environment, so a key stored on this PC cannot serve an agent. Then **Give consent**: an agent on a service sends it your prompts, the files it reads and your project's code. Pick a model from the service's list, name it, **Test it**, **Save agent**.

**Another agent program.** Any program that speaks the Agent Client Protocol (ACP). Start from **Gemini CLI** (`gemini --acp`), **OpenCode** (`opencode acp`), **Hermes Agent** (`hermes acp`, after adding its ACP extra) or **Codex (ACP adapter)** (`codex-acp`), each with a link to the page that says how it starts, or type the command its own documentation gives. Name it and **Save agent**. ERZA starts it in the project's folder without a shell, so on Windows a program installed with npm (a `.cmd` wrapper) cannot start: give `node` as the program and the full path to its script as the first argument.

Every path ends on the saved agent: its state as ERZA checked it, **Test it** where a model is involved, and **Start a chat with it**.

### What "Test it" checks

It asks the model once to call a harmless tool named `ping`, through the same Responses API Codex uses. **Calls tools** means the model did; that is the least an agent needs, not proof it will do real work well. **Did not pass** says why: the model answered without calling the tool, or the server does not offer the Responses API, or it could not be reached. A model that is not loaded yet can take a minute. For a service, the test is one small request to it, sent only after your consent.

### Set one up by hand

**Set it up by hand** at the foot of **Add an agent** opens the full form: any runtime, a provider or an address of its own, a gateway in front of Claude Code (an Anthropic-compatible address and its key variable), and the names of environment variables an ACP program needs.

### Fix, edit or remove an agent

A row that says **Needs attention** shows why in the panel under it. The pencil opens the form. Removing an agent means chats started with it can no longer be continued.

### Give an agent a job: personas

Personas live on [Personas](personas.md). **New persona** asks for:

- **Name**, for example "Reviewer".
- **Runs on**: the agent that does the work.
- **Instructions**: put before the first message of every chat it starts. Three ways to fill them:
  - **Start from a template**: Builder, Reviewer, Tester, Spec writer or Researcher, each with a role, how it works, what it never does and what it reports. Choosing one also sets its usual limits; change any word.
  - **Load from a file**: a `.md` or `.txt` file read once into the box.
  - **Or keep them in a file**: the file's full path. ERZA reads it again at every chat start, after the text in the box, so editing the file is enough. A file that cannot be read stops the chat from starting, with the path named.
  Each part holds up to 16,000 characters by default.
- **When it finishes, hand the work to**: another persona, such as a Reviewer after a Builder. A finished chat of the persona then shows **Hand to Reviewer**, and a Board card waiting for review shows the same button: the next persona starts in a new chat that reads everything the first one did, under its own instructions and limits. Nothing starts by itself, and a chain that would come back to itself is refused.
- **It may not**: change files, run commands, use the network, or use outside tools (MCP and the like). ERZA refuses these for the persona's chats even where the project allows them, and sub-agents and handoffs of such a chat keep the same limits.
- **Monthly budget**: checked before every turn; once its chats have spent it this month, new chats and Continue are refused. Turns whose runtime reports no cost add nothing.

A limit holds only on an agent that asks ERZA before acting: Claude Code, or Codex through its app-server. ERZA refuses to save a limited persona on any other agent, and starts its chats only in a mode that asks (Claude Code: Ask before acting or Plan only; Codex: Read-only sandbox). Anything your own Claude settings already allow never reaches ERZA, so it cannot refuse it.

Start a persona from a project's **Board**. A chat that ran as a persona keeps its limits even after you edit or remove the persona; its header says **as** and the persona's name.

## What the states mean

| Word | Meaning |
|---|---|
| Ready | ERZA's check passed: the program was found, the provider and key are in place, and for a model on this computer its tool test passed. |
| Needs attention | A check failed; the reason is shown: the program was not found, its provider was removed, consent is needed, a variable is not set, the model server does not offer the model, or the tool test did not pass. |
| Not checked yet | A model on this computer whose tool test has not run. Never read as ready. |
| In use | A chat is running on it now. |
| Default | The model the program is set to use when you pick none. |
| stays on this computer / leaves this computer / it decides where your work goes | Where what you give the agent goes. |

A group row shows the most urgent of its agents.

## What a local model must support

Codex drives a local or service model, and it talks to a custom provider only through the OpenAI Responses API (`wire_api = "responses"`; the older chat setting is no longer supported) and does all its work through tool calls. So the server must offer `/v1/responses` (Ollama 0.13.3 and later, LM Studio) and the model must handle tool calls. Many small models answer chat well and still fail at agent work; Ollama's own guidance for Codex is a context window of at least 64k tokens.

In a chat with an ACP program, each tool call it asks permission for comes to you to allow once (never "always"); it may also run tools it does not ask about.

Adding, changing or removing agents is refused from your phone.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_AGY`, `ACC_GEMINI`, `ACC_GROK`, `ACC_PERSONA_INSTRUCTION_CHARS`.
