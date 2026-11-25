import { SUBSCRIPTION_RUNTIMES, type SubscriptionRuntime } from '../../../../../contracts/api.ts';
import { hostOf } from '../../../shared/place.ts';
import { ModelCallError } from '../failure.ts';
import type { ChatMessage } from '../types.ts';
import type { AdapterDef } from './adapter.ts';
import { strictSchema, withoutThinking } from './chat.ts';
import { CLI_LABEL, type CliResult } from './cli.ts';

const FRAME = 'You are a text-only completion service with no tools. The input is a conversation: follow its [system] part and reply as the assistant to its last [user] part. Reply with the reply only.';
const SCHEMA_FILE = 'reply-schema.json';
const OUTPUT_FILE = 'reply.txt';
// Every Codex capability that acts or reaches out; the read-only sandbox and no approvals hold for anything left.
const CODEX_OFF = ['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'computer_use', 'image_generation', 'multi_agent', 'hooks', 'view_image', 'goals'];
const SIGNED_OUT = /not logged in|log ?in|sign(ed)? ?in|unauthori[sz]ed|\b40[13]\b|authenticat/i;

export const runtimeOf = (url: string): SubscriptionRuntime | null => {
  const host = hostOf(url);
  return (SUBSCRIPTION_RUNTIMES as readonly string[]).includes(host ?? '') && url.startsWith('cli://') ? host as SubscriptionRuntime : null;
};

const transcript = (messages: ChatMessage[]) => messages.map((m) => `[${m.role}]\n${m.content}`).join('\n\n');

// No tools, no MCP servers, no settings or memory files, nothing kept: only the sign-in is the person's own.
export const claudeArgs = (model: string, json?: Record<string, unknown>): string[] => [
  '-p', '--output-format', 'json', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--permission-mode', 'dontAsk',
  '--disable-slash-commands', '--no-session-persistence', '--system-prompt', FRAME,
  ...(json ? ['--json-schema', JSON.stringify(json)] : []), ...(model ? ['--model', model] : []),
];

export const codexArgs = (dir: string, model: string, json?: Record<string, unknown>): string[] => [
  'exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--sandbox', 'read-only',
  '-c', 'approval_policy="never"', '-c', 'sandbox_workspace_write.network_access=false', '-c', 'web_search="disabled"',
  ...CODEX_OFF.flatMap((f) => ['--disable', f]), '--color', 'never', '--cd', dir, '--output-last-message', OUTPUT_FILE,
  ...(json ? ['--output-schema', SCHEMA_FILE] : []), ...(model ? ['--model', model] : []), '-',
];

// The error line only: Codex echoes the whole conversation on stderr, which must not reach health or the log.
function failed(runtime: SubscriptionRuntime, said: string): ModelCallError {
  const line = said.split('\n').map((l) => l.trim()).filter((l) => /^(error|fatal)\b/i.test(l)).at(-1) ?? '';
  const why = line.slice(0, 300);
  return new ModelCallError(`${CLI_LABEL[runtime]} did not answer${why ? `: ${why}` : '.'}`, SIGNED_OUT.test(why) ? 'auth' : 'other');
}

interface ClaudeReply { is_error?: boolean; result?: unknown; structured_output?: unknown; api_error_status?: number | null; subtype?: string }

export function claudeText(run: CliResult, json: boolean): string {
  let reply: ClaudeReply;
  try { reply = JSON.parse(run.stdout) as ClaudeReply; } catch { throw failed('claude', run.stderr || run.stdout); }
  const result = typeof reply.result === 'string' ? reply.result : '';
  if (reply.is_error) {
    const auth = reply.api_error_status === 401 || reply.api_error_status === 403 || SIGNED_OUT.test(result);
    throw new ModelCallError(`Claude Code did not answer: ${result.slice(0, 300) || reply.subtype || 'an error'}`, auth ? 'auth' : 'other');
  }
  return json && reply.structured_output !== undefined ? JSON.stringify(reply.structured_output) : withoutThinking(result);
}

export function codexText(run: CliResult): string {
  if (run.output?.trim()) return withoutThinking(run.output);
  throw failed('codex', run.stderr);
}

export const subscription: AdapterDef = {
  needsModel: false,
  probe: '',
  build: {
    chat: (g) => {
      const runtime = runtimeOf(g.settings.url);
      const model = g.settings.model;
      return {
        id: `subscription:${runtime ?? 'unknown'}${model ? `:${model}` : ''}`,
        async complete(messages, options = {}) {
          if (!runtime) throw new ModelCallError(`${g.settings.url} names no program ERZA can use.`, 'other');
          const input = transcript(messages);
          if (runtime === 'claude') return claudeText(await g.cli({ runtime, args: () => claudeArgs(model, options.json), input }, options.signal), !!options.json);
          const json = options.json ? strictSchema(options.json) as Record<string, unknown> : undefined;
          const run = await g.cli({ runtime, args: (dir) => codexArgs(dir, model, json), input: `${FRAME}\n\n${input}`, files: json ? { [SCHEMA_FILE]: JSON.stringify(json) } : {}, output: OUTPUT_FILE }, options.signal);
          return codexText(run);
        },
      };
    },
  },
};
