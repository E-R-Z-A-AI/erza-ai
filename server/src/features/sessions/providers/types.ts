import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import type { AskQuestion, ProviderDescriptor, ProviderMode, RunCeiling, RuntimeSandbox, SandboxStamp, SessionEventBody, SkillScope } from '../../../../../contracts/api.ts';

// How a runtime starts or reaches one MCP server. Carries real environment and header values; never sent to the web app.
// toolRules: the project's per-tool decisions, by the tool's own name; a tool left out is asked about.
// upstream: set on an ERZA proxy spec, where the server it fronts runs. viaBridge: the connection a bridge address stands for. hides: the runtime's own tools this server replaces; Claude does not offer them.
export type McpLaunch = (
  | { name: string; transport: 'stdio'; command: string; args: string[]; env: Record<string, string> }
  | { name: string; transport: 'http' | 'sse'; url: string; headers: Record<string, string> }
) & { toolRules?: Record<string, 'allow' | 'deny'>; alwaysLoad?: boolean; upstream?: 'local' | 'remote'; hides?: string[]; viaBridge?: string };

// A skill chosen for the session: name as the skill declares it, collection is the plugin key for plugin skills.
export interface SessionSkill { id: string; name: string; description: string; path: string; scope: SkillScope; collection: string }

// What "allow for this session" would grant, offered only where the runtime can scope it: covers is said to the
// person, keys identify the calls it covers so a later turn of the same session is not asked again.
export interface SessionGrant { covers: string; keys: string[] }
// What the summary may cut short: a command tool's whole command line, and the files a file tool writes.
// opaque: the runtime did not say what the call runs or writes, so nothing decided in advance may answer it.
// reads: the files a read tool names in its input.
// preview: what a file tool would write, clipped, so the person sees the content and not only the path.
// cwd: the folder the command runs in, when the runtime says.
// ask: person — only the person answers: no tier policy, rule, MCP setting or earlier grant does.
// approvalId: chosen by ERZA's own server-side asker so it can point at the question; a free id is used as given.
// input: the call's own arguments, as the runtime passed them.
export interface ApprovalDetail { command?: string; cwd?: string; paths?: string[]; reads?: string[]; opaque?: boolean; preview?: string; questions?: AskQuestion[]; plan?: string; ask?: 'person'; approvalId?: string; input?: unknown }
export interface ApprovalDecision { allow: boolean; reason: string; scope?: 'once' | 'session'; answers?: Record<string, string> }

// What an agent profile adds to its runtime for a session; a field left out keeps the runtime's own.
// baseUrl: another endpoint for the runtime's model API, keyEnv the name of the variable holding its key; keyProvider: a provider whose stored key is put in the child's environment (under STORED_KEY_ENV) at launch. command, args: how an ACP agent starts.
// contextWindow: the tokens a local server loads the model with, so the runtime compacts before it runs out.
// home: the runtime's own settings folder for this profile instead of the person's.
// ollama: the derived model to make on the server before a turn, so it loads with numCtx tokens of context.
export const STORED_KEY_ENV = 'ERZA_PROVIDER_KEY';
export interface ProfileLaunch { envNames?: string[]; baseUrl?: string; keyEnv?: string; keyProvider?: string; command?: string; args?: string[]; contextWindow?: number; home?: string; ollama?: { base: string; model: string; from: string; numCtx: number } }

// The runtime's own account, read without a turn. signedIn null: it could not tell. until: when a reached usage limit ends.
export interface AccountState { signedIn: boolean | null; limited: boolean; until: string | null; detail: string }

export interface ModelChoice { id: string; label: string; description: string }
// problem: why the runtime's own list could not be read; models may then come from configuration.
export interface ModelList { models: ModelChoice[]; problem: string | null }

// Claude: how to start its CLI inside the container, and the tools that cannot run there. Codex: the permission profile its thread takes in place of a sandbox mode.
export interface TurnSandbox {
  stamp: SandboxStamp;
  // projectSettings: the project's settings with the kit's hooks started by PowerShell, loaded instead of the project's own file.
  // userSettings: the person's own settings without their hooks, loaded instead of their file inside isolation.
  claude?: { instructions: string; spawn: (options: SpawnOptions, hooks: { files: string[]; onStderr: (text: string) => void; onPid: (pid: number) => void }) => SpawnedProcess; disallowedTools: string[]; projectSettings?: Record<string, unknown> | null; userSettings?: Record<string, unknown> | null };
  codex?: { config: Record<string, unknown> };
  // Under a network policy: what the sandbox still lets the runtime reach without ERZA's proxy, in plain words.
  direct?: string[];
}
export type SandboxPrep = (runtime: string, input: { root: string; projectId?: string; mode: ProviderMode; mcpServers: McpLaunch[]; risky?: boolean; unattended?: boolean; strict?: boolean; withoutIsolation?: boolean; egress?: { allow: string[] | null; deny: string[] } }) => Promise<TurnSandbox | null>;

// One turn's handle: an adapter reports only through emit and asks only through requestApproval.
export interface TurnContext {
  root: string;
  prompt: string;
  mode: string;
  resume: string | null;
  mcpServers: McpLaunch[];
  // Absent or null: the runtime's configured default.
  model?: string | null;
  // The runtime's own effort word, already mapped from light, standard or deep; absent: its default.
  effort?: string;
  launch?: ProfileLaunch;
  // Absent: the session chose nothing and the runtime keeps its own discovery. Empty: the session takes no skill.
  skills?: SessionSkill[];
  // The runtime keeps the MCP servers from its own configuration as well as mcpServers.
  keepRuntimeMcp?: boolean;
  // Study mode: the project's own settings stay unloaded and nothing may be written, as far as the runtime allows.
  study?: boolean;
  // Nobody is watching: started by a schedule or another unattended run.
  unattended?: boolean;
  // Unattended only: the folder's what-runs review is accepted for what is there now, so its own settings may load.
  projectSettings?: boolean;
  // Added to the runtime's inherited environment: the harness kit's HARNESS_* identity, never a secret.
  env?: Record<string, string>;
  // ERZA's proxy variables when the policy limits the network, also given where a project's own settings could replace env.
  networkEnv?: Record<string, string>;
  // Absent: no limit. ERZA enforces the minutes itself; an adapter passes on the steps and money its runtime can limit.
  ceiling?: RunCeiling;
  signal: AbortSignal;
  // The session's handoff record as it stands now; an adapter tells it again after the runtime compacts, so no decision is lost to the summary.
  recordText?: () => string | null;
  // An agent that lists the commands it takes per session reports their names here.
  advertiseCommands?: (names: string[]) => void;
  emit: (event: SessionEventBody) => void;
  // key names one model call, so a call reported again replaces its earlier figure.
  reportUsage?: (key: string, model: string | undefined, usage: Record<string, number>) => void;
  requestApproval: (tool: string, summary: string, signal: AbortSignal, grant?: SessionGrant, detail?: ApprovalDetail) => Promise<ApprovalDecision>;
  sandbox?: TurnSandbox;
  // The never-allowed floor, for a runtime that can stop a call itself whatever its mode: the refusal, or null.
  floor?: (tool: string, summary: string, detail?: ApprovalDetail) => string | null;
  // A workflow team member: whether this call is a risky one that must reach the person, whatever the runtime's own settings allow.
  mustAsk?: (tool: string, summary: string, detail?: ApprovalDetail) => boolean;
}

export interface ProviderAdapter {
  readonly descriptor: ProviderDescriptor;
  // Shown when no executable is found and the SDK falls back to its own binary.
  readonly bundledLabel: string;
  readonly signInHint: string;
  executable(): string | null;
  // The runtime is a program this computer must have; a scripted adapter without it is always usable.
  readonly needsProgram?: boolean;
  // The name the runtime itself knows a skill by when it can be limited to it, or null when it can only be listed.
  nativeSkillName?(skill: SessionSkill, root: string): string | null;
  runTurn(ctx: TurnContext): Promise<void>;
  listModels?(): Promise<ModelList>;
  account?(): Promise<AccountState>;
  // Whether this runtime's turns can be put in an OS sandbox on this computer, read without a turn.
  sandboxReadiness?(): Promise<RuntimeSandbox>;
  // Started only from an agent profile that says how; not offered as a runtime of its own.
  readonly profileOnly?: boolean;
}
