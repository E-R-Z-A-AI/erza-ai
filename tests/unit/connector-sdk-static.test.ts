import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.join(import.meta.dirname, '../..');
const CONNECTORS = path.join(ROOT, 'server/src/features/connections/sdk/connectors');
const MAX_LINES = 300;

const FORBIDDEN_MODULES = ['net', 'tls', 'http', 'https', 'http2', 'dns', 'child_process', 'fs', 'vm', 'worker_threads', 'module'];
const FORBIDDEN_CODE: [RegExp, string][] = [
  [/\bprocess\.env\b/, 'reads process.env'],
  [/\beval\s*\(/, 'calls eval'],
  [/\bnew\s+Function\b/, 'uses new Function'],
  [/\bimport\s*\(\s*[^'"\s]/, 'imports a computed module'],
  [/(?<![.\w])fetch\s*\(/, 'uses the global fetch'],
  [/\bWebSocket\b/, 'uses WebSocket'],
  [/\bXMLHttpRequest\b/, 'uses XMLHttpRequest'],
  [/\brequire\s*\(/, 'uses require'],
  [/\bglobalThis\b|(?<![\w.])global\s*\./, 'reaches globalThis'],
  [/\bprocess\s*\[/, 'reads process by name'],
  [/(?<![\w.])Function\s*\(/, 'uses Function'],
  [/\.\s*constructor\s*\.\s*constructor\b|\[\s*['"`]constructor['"`]\s*\]/, 'reaches a constructor of a constructor'],
  [/\(\s*0\s*,\s*eval\s*\)/, 'calls eval indirectly'],
  [/\bprocess\s*\?\./, 'reads process'],
  [/\bprocess\s*\.\s*binding\b/, 'reaches process.binding'],
];
// Node modules a connector may use; anything else, a network or file module above all, is refused.
const NODE_ALLOWED = ['crypto', 'buffer', 'string_decoder', 'util'];
// Inside the SDK only the types; the socket, gateway and guard would let a connector open its own connection.
const SDK_ALLOWED = ['server/src/features/connections/sdk/connector.ts'];
// Shared files a connector may run; any other shared file is a type import at most (net-guard would bypass the declared hosts).
const SHARED_ALLOWED = ['server/src/shared/redact.ts', 'server/src/shared/untrusted.ts'];

// A lint, not a sandbox: string tricks can still reach the process. It is enough only for connectors written and reviewed in
// this repository; a connector from outside needs a real sandbox (a separate process or isolate with no ambient access).
// What a code connector may not do; the file path decides which relative imports stay inside the connector's reach.
export function staticProblems(file: string, text: string): string[] {
  const out: string[] = [];
  if (text.split('\n').length > MAX_LINES) out.push(`${file}: longer than ${MAX_LINES} lines`);
  for (const m of text.matchAll(/^\s*(import|export)\s+(type\s+)?[^;]*?from\s+'([^']+)'|^\s*import\s+'([^']+)'/gm)) {
    const typeOnly = Boolean(m[2]);
    const spec = m[3] ?? m[4]!;
    const mod = spec.replace(/^node:/, '').split('/')[0]!;
    if (FORBIDDEN_MODULES.includes(mod) || spec === 'undici') { out.push(`${file}: imports ${spec}`); continue; }
    if (spec.startsWith('node:')) { if (!NODE_ALLOWED.includes(mod)) out.push(`${file}: imports ${spec}`); continue; }
    if (!spec.startsWith('.')) { out.push(...dependencyProblems(file, spec)); continue; }
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
    const own = /^server\/src\/features\/connections\/sdk\/connectors\/[^/]+\//.exec(file)?.[0];
    const allowed = (own !== undefined && target.startsWith(own)) || SDK_ALLOWED.includes(target) || target === 'server/src/features/connections/definition.ts'
      || SHARED_ALLOWED.includes(target) || (typeOnly && (target.startsWith('server/src/shared/') || target === 'server/src/features/workflows/nodes/module.ts'));
    if (!allowed) out.push(`${file}: imports ${spec} from outside its reach`);
  }
  for (const [re, why] of FORBIDDEN_CODE) if (re.test(text)) out.push(`${file}: ${why}`);
  return out;
}

function dependencyProblems(file: string, spec: string): string[] {
  const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]!;
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')) as { packages: Record<string, { hasInstallScript?: boolean }> };
  const range = pkg.dependencies?.[name];
  const out: string[] = [];
  if (!range || !/^\d+\.\d+\.\d+$/.test(range)) out.push(`${file}: ${name} is not a dependency pinned to an exact version`);
  if (lock.packages[`node_modules/${name}`]?.hasInstallScript) out.push(`${file}: ${name} runs an install script`);
  return out;
}

const walk = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : [])) : []);
const rel = (abs: string) => path.relative(ROOT, abs).split(path.sep).join('/');

describe('code connector static rules', () => {
  const at = 'server/src/features/connections/sdk/connectors/demo/index.ts';

  it('refuses each forbidden import, global, eval, feature import, long file and loose dependency', () => {
    const bad: [string, RegExp][] = [
      ["import net from 'node:net';", /imports node:net/],
      ["import { connect } from 'tls';", /imports tls/],
      ["import { request } from 'undici';", /imports undici/],
      ["import fs from 'node:fs';", /imports node:fs/],
      ["const k = process.env.KEY;", /process\.env/],
      ["eval('1');", /eval/],
      ["const f = new Function('return 1');", /new Function/],
      ["const m = await import(name);", /computed module/],
      ["await fetch('https://x');", /global fetch/],
      ["new WebSocket('wss://x');", /WebSocket/],
      ["import { ServiceCalls } from '../../../calls.ts';", /outside its reach/],
      ["import { egress } from '../../../../workflows/engine/http-step.ts';", /outside its reach/],
      ["import { x } from 'left-pad';", /not a dependency pinned/],
      ["import dgram from 'node:dgram';", /imports node:dgram/],
      ["import os from 'node:os';", /imports node:os/],
      ["import { PinnedSocket } from '../../socket.ts';", /outside its reach/],
      ["import { createNetGateway } from '../../net.ts';", /outside its reach/],
      ["import { resp } from '../redis/resp.ts';", /outside its reach/],
      ["import { egressFetch } from '../../../../../shared/net-guard/index.ts';", /outside its reach/],
      ["await globalThis.fetch('https://x');", /globalThis/],
      ["const e = process['env'];", /process by name/],
      ["const f = Function('return 1');", /uses Function/],
      ["const F = (() => 0).constructor.constructor('return process')();", /constructor of a constructor/],
      ["const F = x['constructor']['constructor'];", /constructor of a constructor/],
      ["(0, eval)('1');", /eval indirectly/],
      ["const e = process?.env;", /reads process/],
      ["process.binding('tcp_wrap');", /process\.binding/],
      ['x\n'.repeat(MAX_LINES + 1), /longer than/],
    ];
    for (const [text, why] of bad) expect(staticProblems(at, text).join(' '), text.slice(0, 40)).toMatch(why);
  });

  it('allows the definition, shared files, its own folder, the SDK types and a type import of the workflow risk', () => {
    const ok = ["import type { ServiceDefinition } from '../../../definition.ts';", "import type { CodeConnector } from '../../connector.ts';", "import { resp } from './resp.ts';", "import { redactSecrets } from '../../../../../shared/redact.ts';", "import type { Risk } from '../../../../workflows/nodes/module.ts';", 'const r = await ctx.net.fetch(url);'];
    for (const text of ok) expect(staticProblems(at, text), text).toEqual([]);
  });

  it('every real code connector passes', () => {
    for (const f of walk(CONNECTORS)) expect(staticProblems(rel(f), fs.readFileSync(f, 'utf8'))).toEqual([]);
  });
});
