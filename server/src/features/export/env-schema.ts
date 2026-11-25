import type { WorkflowVersion } from '../../../../contracts/workflows.ts';
import { profileOf } from './closure.ts';

export interface EnvSchema {
  schemaVersion: 1;
  env: { name: string; description: string; required: boolean }[];
  secrets: { name: string; description: string }[];
  models: { stepId: string; provider: string; model: string }[];
  egressHosts: string[];
  runtimes: { stepId: string; runtime: string; minVersion?: string }[];
  sandbox: { stepId: string; minLevel: 1 | 2 | 3 }[];
}

export interface ProfileEntry { runtime: string; model: string | null; baseUrl: string | null; keyEnv: string | null }

const REF = /\{\{\s*(env|secret)\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

function refs(value: unknown, found: { env: Set<string>; secret: Set<string> }): void {
  if (typeof value === 'string') for (const m of value.matchAll(REF)) found[m[1] as 'env' | 'secret'].add(m[2]);
  else if (Array.isArray(value)) value.forEach((v) => refs(v, found));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => refs(v, found));
}

const hostOf = (url: string): string => { try { return new URL(url).hostname; } catch { return url; } };

export function buildEnvSchema(version: WorkflowVersion, contents: Map<string, unknown>, embeddingProfile: string | null = null): EnvSchema {
  const found = { env: new Set<string>(), secret: new Set<string>() };
  refs(version.definition, found);
  for (const c of contents.values()) refs(c, found);
  const schema: EnvSchema = { schemaVersion: 1, env: [], secrets: [], models: [], egressHosts: [], runtimes: [], sandbox: [] };
  const profile = (id: string) => contents.get(`profile/${id}`) as ProfileEntry;
  for (const node of version.definition.nodes) {
    const c = (node.config ?? {}) as { personaId?: string };
    const profileId = profileOf(node.config);
    if (profileId && node.type !== 'agent.persona' && node.type !== 'agent.loop') {
      const p = profile(profileId);
      if (p.model) schema.models.push({ stepId: node.id, provider: p.baseUrl ? hostOf(p.baseUrl) : p.runtime, model: p.model });
      if (p.baseUrl) schema.egressHosts.push(hostOf(p.baseUrl));
      if (p.keyEnv) found.env.add(p.keyEnv);
    }
    if (node.type === 'trigger.webhook' || node.type === 'flow.wait_event') found.secret.add((node.config as { secret: string }).secret);
    if (node.type === 'http.request') {
      const url = (node.config as { url?: unknown }).url;
      if (typeof url === 'string' && !url.includes('{{')) schema.egressHosts.push(hostOf(url));
    }
    if (node.type === 'agent.persona' && c.personaId) {
      const persona = contents.get(`persona/${c.personaId}`) as { profileId?: string };
      schema.runtimes.push({ stepId: node.id, runtime: persona.profileId ? profile(persona.profileId).runtime : 'unknown' });
    }
  }
  if (embeddingProfile) {
    const p = profile(embeddingProfile);
    if (p.model) schema.models.push({ stepId: 'knowledge-pack', provider: p.baseUrl ? hostOf(p.baseUrl) : p.runtime, model: p.model });
    if (p.baseUrl) schema.egressHosts.push(hostOf(p.baseUrl));
    if (p.keyEnv) found.env.add(p.keyEnv);
  }
  schema.egressHosts = [...new Set(schema.egressHosts)].sort();
  schema.env = [...found.env].sort().map((name) => ({ name, description: `Read from the environment by the workflow ({{env.${name}}}) or a model key.`, required: true }));
  schema.secrets = [...found.secret].sort().map((name) => ({ name, description: `A secret the workflow uses ({{secret.${name}}}). Only its name is exported.` }));
  return schema;
}

// A secret written any way but {{secret.NAME}} would be neither declared above nor resolvable by the runner.
export function undeclaredSecrets(version: WorkflowVersion, schema: EnvSchema): string[] {
  const declared = new Set(schema.secrets.map((x) => x.name));
  const out: string[] = [];
  for (const node of version.definition.nodes) {
    if (node.type !== 'http.request' && node.type !== 'tool.mcp') continue;
    const text = JSON.stringify(node.config);
    const opens = text.match(/\{\{\s*secret\./g)?.length ?? 0;
    const names = [...text.matchAll(REF)].filter((m) => m[1] === 'secret').map((m) => m[2]);
    if (opens !== names.length || names.some((n) => !declared.has(n))) out.push(node.id);
  }
  return out;
}
