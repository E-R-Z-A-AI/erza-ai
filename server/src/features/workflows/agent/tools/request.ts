import type { AgentTool } from '../../../../../../contracts/workflow-agent.ts';
import { fenceUntrusted } from '../../../../shared/untrusted.ts';
import type { AgentStepRequest, Field } from '../../engine/port.ts';
import { asResult, type AgentToolHandle, type ToolDeps } from './handle.ts';
import { matchUrl, parsePattern, requestKey, signedKey } from './request-url.ts';

type Request = Extract<AgentTool, { kind: 'request' }>;

// One method and one address pattern; the model gives the address, query and body, never the method, headers or login.
export function requestTool(t: Request, req: AgentStepRequest, d: ToolDeps): AgentToolHandle {
  if (!d.http || !d.request) throw new Error('Web requests are not available here.');
  if (t.connectionId && !d.signedRequest) throw new Error('Web requests signed with a connected account are not available here.');
  if (t.connectionId && t.secret) throw new Error('Use a connection or a secret for the login, not both.');
  if (t.urlPattern.length > d.request.patternChars) throw new Error(`The address pattern is longer than ${d.request.patternChars} characters (ACC_WORKFLOW_REQUEST_PATTERN_CHARS).`);
  const pattern = parsePattern(t.urlPattern, d.request.schemes);
  if (typeof pattern === 'string') throw new Error(pattern);
  const http = d.http;
  const signed = t.connectionId ? d.signedRequest : undefined;
  const limits = d.request;
  const headers: Record<string, Field> = t.secret ? { [t.secret.header]: { literal: `${t.secret.prefix ?? ''}{{secret.${t.secret.name}}}` } } : {};
  return {
    key: `request_${t.id}`, grantKey: signedKey(requestKey(t.method, pattern), t.connectionId), source: pattern.host, name: `${t.method} ${t.urlPattern}`, approval: t.approval, gate: { kind: 'http' },
    description: `${t.description ?? 'Calls a web address.'} Method ${t.method}; the address must match ${t.urlPattern}.`,
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['url'],
      properties: { url: { type: 'string', description: `The full address, inside ${t.urlPattern}.` }, query: { type: 'object', additionalProperties: { type: 'string' } }, ...(t.method === 'GET' ? {} : { body: { description: 'The request body, as JSON or text.' } }) },
    },
    risky: () => t.method !== 'GET',
    refuse: (args) => {
      const a = (args ?? {}) as { url?: unknown; query?: unknown; body?: unknown };
      if (typeof a.url !== 'string') return 'The call needs a url.';
      if (a.body !== undefined && t.method === 'GET') return 'A GET request takes no body.';
      if (a.body !== undefined && JSON.stringify(a.body).length > limits.bodyChars) return `The body is longer than ${limits.bodyChars} characters (ACC_WORKFLOW_REQUEST_BODY_CHARS).`;
      return matchUrl(pattern, withQuery(a.url, a.query));
    },
    call: async (args, signal) => {
      const a = (args ?? {}) as { url: string; query?: unknown; body?: unknown };
      const url = withQuery(a.url, a.query);
      const refused = matchUrl(pattern, url);
      if (refused) throw new Error(refused);
      const step = { runId: req.runId, nodeId: req.nodeId, attempt: req.attempt, scope: req.scope, runAs: req.runAs, projectId: req.projectId, emit: () => {}, signal };
      const out = signed
        ? await signed({ ...step, connectionId: t.connectionId!, method: t.method, url, ...(a.body === undefined ? {} : { body: a.body }) })
        : await http({ ...step, method: t.method, url: { value: url }, headers, ...(a.body === undefined ? {} : { body: { value: a.body } }) });
      return fenceUntrusted(asResult({ status: out.status, ok: out.ok, body: out.body }, d.outputChars), `request ${pattern.host}`, d.labelChars ?? 0);
    },
  };
}

function withQuery(url: string, query: unknown): string {
  if (!query || typeof query !== 'object') return url;
  try {
    const u = new URL(url);
    for (const [k, v] of Object.entries(query as Record<string, unknown>)) u.searchParams.set(k, String(v));
    return u.toString();
  } catch { return url; }
}
