# The executor

Hooks and approvals are defence in depth: an agent that has a shell can run anything the checks do not recognise. For
unattended work ERZA can instead own the execution path. The agent gets no shell and no file writer of its own; it asks
ERZA, and ERZA decides, runs the action in a separate git worktree and keeps a receipt.

It is off by default (`ACC_EXECUTOR_UNATTENDED=1` turns it on). Off, nothing described here exists: no tool is added, no
option changes, the routes are not mounted.

## What changes when it is on

For a session that is both unattended (a schedule run or an automatic hand-off) and on Claude:

- The session starts in its own git worktree (the same copy that `isolation` makes). A project that is not a git
  repository, or a full set of copies, gives no worktree; the session still starts, and every action is refused.
- Claude's own `Bash`, `PowerShell`, `Write`, `Edit`, `MultiEdit`, `NotebookEdit`, `Monitor`, `BashOutput` and
  `KillShell` are switched off (`ACC_EXECUTOR_HIDE_TOOLS`). ERZA's `erza-executor` MCP server is added instead, with
  `run_command`, `write_file` and `edit_file`. `Read`, `Glob` and `Grep` stay native.
- Each call goes to `/api/executor/:sessionId/run|write|edit`: **policy, then runner, then receipt**.

Interactive sessions, team children and Codex sessions are not touched. Codex keeps its native tools inside its own
read-only or workspace-write sandbox (it cannot run in a bypass mode unattended already); the executor does not wrap it.

## The flow

`ActionRequest` (an immutable action id made by ERZA, session, project, kind `command | write | edit`, working folder)
becomes a `PolicyDecision` (`deny | allow-in-sandbox | require-human`, with reasons) and then an `ExecutorReceipt`
(decision, exit code, stdout and stderr clipped, changed files with their sha256, start and end). The request and the
receipt are both written to the Activity log (area `executor`) with the same action id, and the receipt is also appended
to `executor/<sessionId>.jsonl` in the data folder (`ACC_EXECUTOR_DIR`). Secrets in the output are redacted before it is
kept. A refused action has a receipt too.

## The policy

All of it reuses what the interactive path already has:

- No worktree: everything is denied. ERZA never runs an unattended agent on the real project folder.
- A session in a read-only mode (`ACC_EXECUTOR_READ_ONLY_MODES`, default `plan,read-only`): everything is denied.
- Default-deny: an unattended command runs only if every part of it (after splitting on `;`, `&&`, pipes, substitutions and nested shells) starts with an entry of `ACC_EXECUTOR_ALLOWLIST`. Inline code (`python -c`, `node -e`, `powershell -Command`, `bash -c`, `cmd /c`) needs its own entry. A file the run wrote or changed is never executed, `npm run` takes only names in `ACC_EXECUTOR_ALLOWED_SCRIPTS` (and none once package.json changed), and a package install needs `--ignore-scripts` (pip install is refused) unless `ACC_EXECUTOR_ALLOW_INSTALLS` is on. The reason is in the receipt.
- No OS sandbox: everything is denied unless `ACC_EXECUTOR_SANDBOX=docker` and the health check passes (docker answers,
  `ACC_EXECUTOR_SANDBOX_IMAGE` is present). The reason is in the receipt and the API answer. Read-only runs never reach
  the executor, so they need no sandbox.
- The never-allowed floor (`commandDanger`, with the lexer that reads `bash -c`, `cmd /c`, aliases and the like): refused.
- A flagged command, or a write to a protected place (`ACC_PROTECTED_PATHS` and the built-in list): `require-human`,
  which for an unattended run becomes `deny` ("nobody to ask").
- A path or working folder that resolves outside the worktree (through `..`, an absolute path or a link): denied. A
  credential file (`.env`, keys, `.npmrc` and so on) is never written.
- A command that sends data off the computer (a web request, `git push`) when the session's data guard has seen a
  secret, a private file or personal data: denied, whatever the guard's block or warn mode.
- The same command when the task text carries a risk flag in `ACC_EXECUTOR_RISK_FLAGS` (the words of the Auto router):
  `require-human`, so denied.
- A policy check that throws denies.

## The OS sandbox

With `docker`, every command runs as `docker run --rm` (see `sandbox-args.ts`): the run's worktree is the only mount
(read-write, at `ACC_EXECUTOR_SANDBOX_MOUNT_PATH`), `--network none` by default, a non-root user, `--cap-drop ALL`,
`no-new-privileges`, pids/memory/cpu limits, a read-only root file system with a tmpfs `/tmp`, and only the variables in
`ACC_EXECUTOR_SANDBOX_ENV_ALLOW`. ERZA never starts Docker or pulls the image; `erza doctor` reports both under **Executor sandbox**. File writes
stay in ERZA and are held to the worktree by the same containment check as before. Limits: git inside the container
cannot see the main repository, and the changed-files list is read by the host's git.

**Host git on a worktree.** An agent can write inside its worktree, so ERZA does not trust what git finds there. Before
every host git call it checks that the worktree's `.git` still points at the gitdir recorded when the copy was made, and
it runs git with hooks, the filesystem monitor, a custom SSH command and attribute files switched off, with only the
names in `ACC_EXECUTOR_ENV_ALLOW` in its environment. If the check fails, git is not run.

## The runner

- A command runs with the shell in `ACC_EXECUTOR_SHELL` (PowerShell on Windows, `sh -c` elsewhere), in the worktree, with
  only the environment names in `ACC_EXECUTOR_ENV_ALLOW`. No token or API key of ERZA's own environment is inherited.
- It is stopped, with its whole process tree, after `ACC_EXECUTOR_TIMEOUT_MS`. Output is capped at
  `ACC_EXECUTOR_OUTPUT_CHARS` per stream; the agent gets back at most `ACC_EXECUTOR_RESULT_CHARS`.
- Changed files are what `git status` shows before and after the command, with the hash each has afterwards; a deleted
  file has no hash. Writes and edits are hashed directly. `write_file` is capped by `ACC_EXECUTOR_WRITE_MAX_BYTES`;
  `edit_file` needs its text to occur exactly once.
- One action runs at a time per session, so the changed files of two actions are not mixed.
- The runner checks containment again, so a policy bug alone does not let a write out.

## What is not enforced

Be honest about the limits; a worktree is a copy, not a jail.

- **Without the sandbox, a command can still touch anything the ERZA process can.** The policy reads the command text; it
  does not confine the process. That is why an unattended run that writes is refused unless `ACC_EXECUTOR_SANDBOX=docker`
  is on and healthy. With it, a command sees only the run's worktree, but the allowlist, the floor and the data guard
  still read text: a path built at run time or an interpreter with code you allowed is only as safe as the container.
- File writes (`write_file`, `edit_file`) happen in ERZA, not in the container; they are held to the worktree by the
  containment check.
- Files git ignores are not listed as changed (`node_modules`, a `.env` a command wrote).
- The data-guard check needs the data guard on (`ACC_DATA_GUARD`); with it off there are no labels to refuse on.
- Network use is not recorded in the receipt. With the sandbox on the network is off by default
  (`ACC_EXECUTOR_SANDBOX_NETWORK`); changing it opens it.
- Skills and slash commands that expand into shell commands run outside the executor.
- Team children are not unattended in ERZA's records, so they keep their native tools and approvals.
- The MCP proxy hides and rechecks the project's other MCP tools (see [MCP proxy](mcp-proxy.md)); with the proxy off (`ACC_MCP_PROXY`, the default),
  those tools stay governed by the per-tool rules.
- Schedules offer writing modes only while the executor is on with `ACC_EXECUTOR_SANDBOX=docker`, and only for the
  runtime it serves (`writes` in `scheduleEnv`, `server/src/app.ts`; `unattendedModes` in
  `server/src/features/schedules/modes.ts`). The runner checks `sandboxProblem` before each writing run and fails it
  with the reason when Docker or the image is missing. A read-only schedule still gets the tools, and every action is refused.

## Measured risk

Agents may work less well without their native tools: they are tuned to `Bash`, `Edit` and `Write`, and a refused
command ends their attempt. The success rate of unattended runs with and without the executor has not been compared yet,
so the flag stays off by default.

## Settings

All in [Configuration](../configuration.md), under the `ACC_EXECUTOR_*` keys.
