import { isLocal } from '../../shared/place.ts';
import { invocations, splitHeredocs, type Invocation } from './command-words.ts';
import { isInterpreter, scriptCanReachNetwork } from './script-network.ts';

const WEB = new Set(['curl', 'wget', 'iwr', 'irm', 'invoke-webrequest', 'invoke-restmethod', 'start-bitstransfer']);
const DNS = new Set(['nslookup', 'resolve-dnsname', 'dig', 'host']);
const RAW = new Set(['nc', 'ncat', 'socat', 'telnet', 'ftp', 'sftp', 'rclone']);
const COPIERS = new Set(['scp', 'rsync']);
const GIT_PUSH = /\bgit\s+(?:-\S+\s+)*push\b/i;
const URLS = /^[a-z][a-z0-9+.-]*:\/\//i;
const HOST_LIKE = /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/;
const REMOTE_SHAPE = /^[\w.@-]{2,}:|^rsync:\/\//;
const MCP = /^mcp__(.+?)__/;

export interface SinkRules { tools: string[]; localServers: Set<string> }

// MCP tool names carry the server name with anything outside [A-Za-z0-9_-] turned into _.
export const mcpName = (server: string) => server.replace(/[^A-Za-z0-9_-]/g, '_');

// shortcut: a server that is not known to be local counts as remote; a local stdio server may still call out.
export function toolSink(tool: string, rules: SinkRules): string | null {
  if (rules.tools.includes(tool)) return tool;
  const server = MCP.exec(tool)?.[1];
  return server && !rules.localServers.has(server) ? `the remote MCP server ${server}` : null;
}

// ERZA's own bridge is on loopback too, and a request to it carries the token: it counts as leaving.
const stays = (url: string, bridgePort?: number) => isLocal(url) && (bridgePort === undefined || new URL(url).port !== String(bridgePort));

function webRequest({ args }: Invocation, bridgePort?: number): boolean {
  const words = args.filter((a) => !a.startsWith('-'));
  const urls = words.filter((a) => URLS.test(a));
  const bare = words.filter((a) => HOST_LIKE.test(a));
  return urls.length === 0 || urls.some((u) => !stays(u, bridgePort)) || bare.some((h) => !stays(`http://${h}`, bridgePort));
}

function sinkOf(call: Invocation, bridgePort?: number): string | null {
  const { cmd, args } = call;
  if (WEB.has(cmd)) return webRequest(call, bridgePort) ? 'a web request' : null;
  if (DNS.has(cmd)) return 'a DNS lookup';
  if (RAW.has(cmd)) return `${cmd}`;
  if (COPIERS.has(cmd)) return args.some((a) => !a.startsWith('-') && REMOTE_SHAPE.test(a) && !/^[a-z]:[\/]/i.test(a)) ? cmd : null;
  if (cmd === 'gh') return args[0] === 'gist' && args[1] === 'create' ? 'gh gist create' : null;
  if (cmd === 'aws') {
    const words = args.filter((a) => !a.startsWith('-'));
    return (words[0] === 's3' && ['cp', 'mv', 'sync'].includes(words[1]) && (words.at(-1) ?? '').startsWith('s3://')) || (words[0] === 's3api' && words[1] === 'put-object') ? 'aws s3' : null;
  }
  return null;
}

const SCRIPT_SINK = 'a script that can reach the network';
const INLINE = /(?<![\w.-])(python[\d.]*|py|node|deno|bun|perl|ruby|php)(?:\.exe)?\s+(?:\S+\s+)*?(?:-[a-zA-Z]*[cepErx]\b|--eval\b|--print\b|eval\b)/i;

// Code handed to an interpreter by heredoc or inline is judged as code, not as shell words.
function scriptSink(command: string): string | null {
  if (splitHeredocs(command).scripts.some((s) => scriptCanReachNetwork(s.code, s.interpreter))) return SCRIPT_SINK;
  const inline = INLINE.exec(command)?.[1].toLowerCase();
  return inline && isInterpreter(inline) && scriptCanReachNetwork(command, inline) ? SCRIPT_SINK : null;
}

export function commandSink(command: string | undefined, bridgePort?: number): string | null {
  if (!command) return null;
  if (GIT_PUSH.test(command)) return 'git push';
  const script = scriptSink(command);
  if (script) return script;
  for (const call of invocations(command)) { const found = sinkOf(call, bridgePort); if (found) return found; }
  return null;
}
