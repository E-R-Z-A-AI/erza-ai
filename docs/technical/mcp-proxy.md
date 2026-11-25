# MCP proxy

With `ACC_MCP_PROXY=1` (default off), an unattended session reaches the project's MCP servers only through an ERZA
proxy. The proxy hides tools the project has not allowed and asks ERZA about every call before forwarding it, so a
runtime's own permission mode cannot reach a tool the policy hides.

## When it applies

A session started by a schedule, an event trigger or a handoff that continues unattended, and the children of a team run.
Interactive sessions are untouched, and so is ERZA's own `erza-tools` server. With the flag off nothing changes.

## Where the server list travels

The Claude Agent SDK serialises its `mcpServers` option into a `--mcp-config <json>` argument of the `claude` process,
which any process of the same user can read from the process list, keys and headers included. ERZA therefore does not
pass `mcpServers`. It writes the list to a file `<ACC_CLAUDE_MCP_CONFIG_DIR>/<random>.json` (default: `mcp-config` in the
data folder; mode 0600, folder 0700) and gives the SDK `extraArgs: { 'mcp-config': <path> }`, so only the path is on the
command line. The file is deleted when the turn ends. Limits: on Windows the file mode is not enforced, so the protection
is the user profile's own folder permissions; a file stays behind if the bridge is killed during a turn. Servers
started for a session still get their own `env` as process environment, which `claude` hands on to them. The Codex path
sends its list over stdin and is unaffected.

## What changes when it is on

For such a session each project MCP server handed to the runtime keeps its name and its tool rules but is started as
`mcp-server/mcp-proxy.ts`. The real server's command, arguments, environment, URL and headers travel in the proxy's
environment (`ERZA_MCP_UPSTREAM`). That is the proxy process's environment, not its command line, but the server
list that holds it still has to reach Claude Code (below). The proxy connects to the real server as an MCP client
and serves the agent:

- `tools/list`: only tools the project has explicitly allowed. A tool with no rule counts as `ask`, and an unattended
  run has nobody to ask, so it is hidden as well as a denied one.
- `tools/call`: ERZA checks the call first (`POST /api/executor/mcp-check`), and the proxy forwards it only if allowed.
  A refusal returns an error result with the reason. If ERZA does not answer within `ACC_MCP_PROXY_TIMEOUT_MS`, the
  call is refused. An error from the real server is passed on, clipped to `ACC_MCP_PROXY_RESULT_CHARS`.

The data guard also treats the proxy by where the real server runs (a stdio server or a loopback URL is local, anything
else is a sink), not by the proxy's own stdio transport.

## What the check enforces

In order, for one call: the tool rule (`deny`, or no `allow`, refuses); every text value in the arguments, to the
depth and count limits (`ACC_MCP_PROXY_ARG_LIMIT`; more is refused), read as a command by the danger rules
(`ACC_DANGER_CHECK_MAX_CHARS` applies; any finding refuses, because nobody can answer a question); values that look like
paths (path-like keys or shapes, URLs excluded) against the protected and sensitive paths; and the session's data
guard, so a non-local server is refused after the session has seen a secret or a private file. Every list and every
decision is written to the Activity log (area `mcp`, with the session id).

A team child is stricter here than in the conversation: where the lead's person could answer a question, the proxy
still treats an unallowed tool as refused.

## Limits

- A stdio server still runs as a local process with its own access to files and network. The proxy controls which calls
  reach it, not what the process does with them.
- The text scan is heuristic. A string longer than `ACC_DANGER_CHECK_MAX_CHARS` under a key that does not look like a
  command (`command`, `cmd`, `script`, `shell`, `exec`, `code`) is read only for its first part.
- A server that reorders or renames tools is judged by the names it offers now, against rules saved by tool name.
- A tool the agent's own runtime provides (Bash, Write) is not covered; that is the executor's job.

## Config

`ACC_MCP_PROXY`, `ACC_MCP_PROXY_SERVER`, `ACC_MCP_PROXY_ARG_LIMIT`, `ACC_MCP_PROXY_RESULT_CHARS`,
`ACC_MCP_PROXY_TIMEOUT_MS`. See [configuration](../configuration.md).
