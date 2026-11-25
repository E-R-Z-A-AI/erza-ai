# MCP

Connections give agents extra tools, such as reading a database or a calendar. Test one, then turn it on for a project: new chats there get it.

![The MCP screen with three tested connections](../assets/mcp.webp)

## Where connections come from

Each connection says where it was found: **Claude Code** (your Claude configuration), **Codex** (`codex mcp list`), **This repository** (the project's `.mcp.json`), **Added here**, or **ERZA tools (built in)**.

## Common tasks

### Add a remote server

Under **Add a remote server**, fill in **Name** and **Address** (`http://` or `https://`), and if the server needs one, a **Header** and **Header value**. Press **Add connection**.

Only a server reached at an address can be added here. A local program is added in Claude Code or Codex, and then shows up here. The header value stays on this computer and is never shown again.

### Test a connection

Press **Test it**. For a local program ERZA starts it, reads its tool list, then stops it. For a remote server it asks for the tool list. No tool is called.

### Trust a server a repository defines

A server from a project's `.mcp.json` shows **Review first**, because the repository defined it, not you. Open it, read what it runs under **Details**, then press **Trust it**.

### Turn a connection on for a project

Press **Turn on** (or **Turn on for …** in the details). This also approves its tool list as last tested. **Use it in …** then opens a new chat that has its tools.

The checkbox **Also give chats in … the servers Claude Code already has** passes your own Claude Code servers (such as claude.ai connectors) to chats too. Off: Claude Code chats here get only the connections turned on in ERZA. Codex always loads its own.

### Set a rule per tool

Open a connected server and set a tool to **Allow**, **Ask** (the default) or **Deny**. Allowed calls are still logged; a denied tool is never shown to the agent.

### Approve a changed tool list

When a server's tools change, it shows **Changed** and chats in that project stop getting it. Read the changes, then press **Approve the changes**.

### Find servers in the catalog

The **Catalog** tab has three sources: **Saved here**, **Curated** (GitHub, Notion, Stripe, Figma, Linear, Sentry, Gmail, Google Calendar and others, with badges for what each reads, writes, sends or spends), and the **Official registry**. **Connect** fills in the add form for an online server. Listing or saving a definition installs, starts and trusts nothing.

## ERZA tools (built in)

A chat that has them is told, in one or two lines at the start, to search with `knowledge_search` before grepping widely and to look at `file_outline` before reading a large file whole (a project that is not software is told to search its documents). A tool you set to deny is not named. The wording is a setting; empty turns it off.

Claude Code is given these tools in full at the start of a chat. Left to itself it keeps the tools of an MCP server behind its tool search: the agent sees their names only and has to look one up before it can call it. In ten measured chats on real tasks an agent never did that by itself, hint or no hint; it used ERZA's search only when the request told it to, and its first step was then to look the tool up. Showing them in full costs about 5,000 characters on every chat.

They are on for a project from its first chat. If you switch them off, or on, before that first chat, your choice is kept.

ERZA ships its own MCP server. Turned on for a project, it gives chats these tools:

| Tool | What it does |
|---|---|
| `knowledge_search` | Searches the project's documents and returns passages with file and location. |
| `related_files` | The files linked to one file in the knowledge map. |
| `impact` | For one file: what depends on it and what it depends on. Read-only. |
| `file_outline` | For one file: its functions, classes and types with line numbers, its size and line count. Read-only. |
| `transcribe_file` | A project audio or video file to timestamped text, through your transcription service. |
| `ocr_file` | A project PDF, scan or image to Markdown, through your OCR service. |
| `recall_memory` | Your profile and remembered entries, as a chat is given them. Read-only. |
| `session_search` | Searches what you and agents said in past conversations of this project (or all your projects when asked), with the lines around each match, or reads part of one conversation. Nothing from a project excluded from memory, nothing while memory is paused. Read-only. |

A team lead also gets `delegate_task`, `task_status`, `task_result`, `list_tasks` and `cancel_task`. Each call still comes to you for approval unless you set that tool to **Allow**. A file path that leaves the project folder, or names a credential file, is refused.

## What the states mean

| Word | Meaning |
|---|---|
| Connected | The last test worked. |
| Failed | The last test failed; the error is shown. |
| Needs sign-in | The server wants you to sign in. For a remote connection, **Sign in** opens the service's sign-in page in your browser; ERZA keeps the token (encrypted for your Windows user; an owner-only file elsewhere) and gives it to every runtime. A local server signs in where it is configured: for Codex `codex mcp login <name>`, for Claude `/mcp` in a Claude chat. |
| Not tested | Not tested yet. |
| Review first | Defined by a repository; trust it before it can run. |
| Approved | Its tools are the ones you approved. |
| Changed | Its tools changed; chats do not get it until you approve again. |
| Not approved yet, Not checked | Test it to compare its tools with what you approved. |
| Online, Local program | In the catalog: can be added from here, or must be added in your runtime. |

From your phone, adding, removing, trusting or turning on connections and changing tool rules are refused. See [Security](../security.md#phone-access).

## Signing in to a remote connection

Most hosted servers (Notion, Linear, GitHub, Figma, Sentry and others) ask you to sign in with the service itself. When a test answers **Needs sign-in**, press **Sign in**: ERZA finds the service's sign-in server, registers itself as a client, and opens the sign-in page in a new tab. After you approve, the tab says **Signed in**; come back to ERZA and the connection is tested again.

- The token stays on this computer, encrypted for your Windows user (an owner-only file elsewhere), and is renewed before it runs out. Chats in Claude, Codex and the other runtimes reach the connection through ERZA's small relay, which asks ERZA for the current token whenever it connects and reconnects once when the server refuses an old one, so a long chat keeps working. The token itself never appears in a chat's configuration.
- The service's sign-in page names ERZA.
- A sign-in link works once and for a limited time.
- A service that does not register clients by itself, such as Google, needs your own OAuth client: open **Use your own OAuth client**, enter its client ID (and secret), and give that client the redirect address shown there.
- **Sign out** removes the token; the connection asks for a sign-in again on its next test.

## Accounts for workflow steps

Gmail, Slack, GitHub and other accounts that workflow steps act with are connected on **Apps**, not here. See [Apps](apps.md).

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_CONTEXT_TOOL_HINT`, `ACC_CONTEXT_TOOL_HINT_GENERAL`, `ACC_ERZA_TOOLS_ALWAYS_LOAD`, `ACC_MCP_SIGN_IN_CLIENT_NAME`, `ACC_MCP_SIGN_IN_MS`, `ACC_MCP_TOKEN_REFRESH_MS`.
