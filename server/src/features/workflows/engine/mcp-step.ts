import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { isLocal } from '../../../shared/place.ts';
import type { Policy } from '../../access/index.ts';
import type { McpConnections } from '../../mcp/index.ts';
import { transportFor } from '../../mcp/index.ts';
import { egressRefusal } from './http-step.ts';
import type { Field, RuntimeBindings, StepRequest } from './port.ts';
import { SecretUse, type SecretLookup } from './secret-use.ts';

export interface McpVerdict { allow: boolean; reason: string }
export interface McpStepDeps {
  connections: Pick<McpConnections, 'specs'>;
  secret: (name: string, req: StepRequest) => ReturnType<SecretLookup>;
  policy: (req: StepRequest) => Promise<Policy>;
  // The command-rule screen of an MCP call, as an unattended session gets it; the person's allow/deny rule is applied here, not in it.
  screen: (call: { projectId: string | null; server: string; tool: string; arguments: unknown }) => McpVerdict;
  clientName: string;
  outputChars: number;
  previewChars: number;
  fetchFn: typeof fetch;
}

export const NEVER = 'ERZA never runs this';
const shown = (f: Field) => ('literal' in f ? f.literal : f.value);

function textOf(result: Record<string, unknown>): unknown {
  if (result.structuredContent !== undefined) return result.structuredContent;
  const text = (Array.isArray(result.content) ? result.content : []).flatMap((c: { type?: string; text?: string }) => (c.type === 'text' && typeof c.text === 'string' ? [c.text] : [])).join('\n');
  if (/^\s*[{[]/.test(text)) { try { return JSON.parse(text); } catch { /* kept as text */ } }
  return text;
}

// A tool the person has allowed runs; any other asks first. A denied tool, or one ERZA never runs, is refused outright.
export function mcpStep(d: McpStepDeps): NonNullable<RuntimeBindings['tool']> {
  return async (req) => {
    const { specs } = await d.connections.specs([req.connectionId], req.projectId ?? undefined);
    const found = specs[0];
    if (!found) throw new Error(`The connection ${req.connectionId} is not available here: it may be removed, untrusted, not switched on for this project, or its tools changed since you approved them.`);
    const spec = found.spec;
    const rule = spec.toolRules?.[req.tool];
    if (rule === 'deny') throw new Error('Denied by your MCP tool policy.');
    const use = new SecretUse((name) => d.secret(name, req));
    try {
      const remote = spec.transport === 'stdio' ? spec.upstream === 'remote' : !isLocal(spec.url);
      if (remote) {
        const policy = await d.policy(req);
        const tier = policy.deniedTiers.find((t) => t === 'network' || t === 'external');
        if (tier) throw new Error(`Policy denies the ${tier} tier, and this connection is remote.`);
        const refusal = spec.transport === 'stdio' ? null : egressRefusal(spec.url, policy);
        if (refusal) throw new Error(refusal);
      }
      const verdict = d.screen({ projectId: req.projectId, server: spec.name, tool: req.tool, arguments: Object.fromEntries(Object.entries(req.arguments).map(([k, f]) => [k, shown(f)])) });
      if (!verdict.allow && verdict.reason.startsWith(NEVER)) throw new Error(verdict.reason);
      if (!req.approved && (rule !== 'allow' || !verdict.allow)) {
        const preview = JSON.stringify(Object.fromEntries(Object.entries(req.arguments).map(([k, f]) => [k, shown(f)]))).slice(0, d.previewChars);
        return { kind: 'needs-approval', question: `Run the tool ${req.tool} on ${spec.name}? ${rule === 'allow' ? verdict.reason : 'You have not allowed it to run on its own.'} Arguments: ${preview}`, risk: `Runs the tool ${req.tool} on ${spec.name} with the arguments shown.` };
      }
      const args: Record<string, unknown> = {};
      for (const [k, f] of Object.entries(req.arguments)) args[k] = await use.field(f);
      const client = new Client({ name: d.clientName, version: '1' });
      try {
        await client.connect(transportFor(spec, undefined, remote && spec.transport !== 'stdio' ? d.fetchFn : undefined), { signal: req.signal });
        const result = await client.callTool({ name: req.tool, arguments: args }, undefined, { signal: req.signal });
        const out = textOf(result);
        if (result.isError) throw new Error(`The tool failed: ${typeof out === 'string' ? out : JSON.stringify(out)}`.slice(0, d.outputChars));
        return { kind: 'done', result: use.hideDeep(typeof out === 'string' ? out.slice(0, d.outputChars) : out) };
      } finally { await client.close().catch(() => {}); }
    } catch (e) {
      throw new Error(use.hide(e instanceof Error ? e.message : String(e)));
    }
  };
}
