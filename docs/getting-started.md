# Getting started

ERZA runs on your own computer and opens in your browser. This page takes you from a fresh download to your first agent chat in about ten minutes.

## Before you start

You need Node.js, PowerShell (7 preferred), Git, and at least one agent (Claude Code, Codex, Gemini CLI, Grok Build or Antigravity CLI) that is already signed in. The [Prerequisites](prerequisites.md) page lists versions and how to check each one.

## Install

Open PowerShell in the folder where you keep your tools and run:

```powershell
git clone <repository-url> erza
cd erza
npm install
npm run setup
```

`npm install` fetches what ERZA is built on. `npm run setup` checks the prerequisites and prints how to install any that are missing, creates your `.env` from `.env.example` (it never overwrites one you have), and builds the web app. It is safe to run again.

## Start ERZA

```powershell
npm start
```

`npm start` reads your `.env` file (a variable already set in your environment wins), starts the local services you listed there, and opens ERZA in your browser at `http://127.0.0.1:4517`. To start without opening the browser, set `ACC_NO_OPEN=1`. A bad setting, a port already in use or a data folder it cannot write stops the start with one sentence that says what to change.

Keep the window open while you use ERZA. To stop it, press Ctrl+C in that window (a second Ctrl+C stops at once), or run `npm run erza -- stop` from another one. `stop` refuses while chats are running, unless you add `--force`.

If something does not work, run the doctor. It prints one line per check (PASS, WARN, FAIL or SKIP) with what to do, whether ERZA is running or not:

```powershell
npm run erza -- doctor
```

## Your first ten minutes

Home shows a **Getting started** checklist: your prerequisites, then four steps, each with its state (**Done** or **To do**) and a button: **Tell ERZA about you**, **Add your first project**, **Set up model services** (optional) and **Try a first chat**. **Hide** puts it away; it comes back if a prerequisite fails. In short:

1. **Add a project.** Open **Projects**. Under **Use a folder I already have**, type the folder path (or click **Browse**), then **Add project**. Or choose **Start a new project** for research, planning or writing; it makes a new empty folder for you. See [Projects](screens/projects.md).
2. **Tell ERZA who you are.** Open **Memory** and write a few lines under **About you**: who you are, how you like to work, rules an agent must keep. Every chat is told this before your request. See [Memory](screens/memory.md).
3. **Start a chat.** On **Home**, under **Start a chat**, pick the project and the agent, type what the agent should do, and press **Start**. Or open the project's **Chats** screen for more options. See [Chats](screens/sessions.md).
4. **Answer approvals.** When the agent wants to change a file or run a command, a card says **Needs your decision**. Choose **Allow** or **Deny**. Nothing risky happens without you.
5. **Check the Dashboard.** It shows the seven layers of your setup and what still needs a look. See [Dashboard](screens/dashboard.md).

## Optional next steps

- Turn on skills for a project: [Skills](screens/skills.md).
- Give agents extra tools with MCP connections: [MCP](screens/mcp.md).
- Search your documents by meaning, transcribe recordings and read scans with local models: [Know-how: local models](know-how.md#set-up-local-models-with-ollama-and-whispercpp).
- Ask questions of your PDF, Word, Excel and PowerPoint files, with the page of each answer: install Docling and bge-m3, then use **Ask documents** on Knowledge. See [Prerequisites](prerequisites.md#for-documents) and [Knowledge](screens/knowledge.md).
- See what a kit project costs and how it is going: the **Kit numbers** tab on the Dashboard. See [Concepts](concepts.md#kit-numbers-and-drift).
- Run a prompt every morning: [Know-how: a daily brief](know-how.md#a-daily-brief-every-morning).
- Use ERZA from your phone: [Know-how: phone access](know-how.md#use-erza-from-your-phone).

## Where your data lives

ERZA keeps what it owns (registered projects, chat history, memory, settings, the Activity log) in one data folder: `%LOCALAPPDATA%\agent-command-center` on Windows. Your project folders stay where they are. To make a copy of the data folder, run `npm run erza -- backup`; see [Backups](know-how.md#back-up-and-restore).

## Update ERZA

Run `npm run erza -- backup`, then `git pull`, `npm install` and `npm run setup`, then `npm start`. If ERZA is running, run `npm install` in its folder and then `npm run erza -- update` instead (not `npm ci`, which deletes `node_modules` under the running app). See [Updating](lifecycle.md#updating).

## Remove ERZA

Run `npm run erza -- autostart off`, stop ERZA, and delete its folder. The data folder, its backups (beside it, in a folder ending in `-backups`), your general-project folders and your repositories stay on disk until you delete them yourself. ERZA never changes your Claude Code, Codex or Ollama installations.

## Start ERZA when you sign in

```powershell
npm run erza -- autostart on
```

This adds a Windows scheduled task, for your account only, that runs `npm start` in a minimised window when you sign in. `autostart off` removes it, and `autostart status` tells you whether it is on.
