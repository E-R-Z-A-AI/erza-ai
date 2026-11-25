import { nodeSpec } from '../../workflows/index.ts';
import { readSource } from '../source/schema.ts';
import { dropSecrets } from '../source/scan.ts';
import { convertExternal, type ConvertDeps, type Converted } from './convert.ts';

export type RegistryDeps = Pick<ConvertDeps, 'has' | 'check' | 'ports' | 'writes' | 'isTrigger'>;

const parsed = (type: string, config: unknown) => {
  const s = nodeSpec(type);
  if (!s) return null;
  const r = s.config.safeParse(s.migrate ? s.migrate(config) : config);
  return r.success ? { s, config: r.data } : null;
};

// The node registry as the converter sees it; a problem names fields and rules, never the value that broke them.
export const registryDeps: RegistryDeps = {
  has: (type) => nodeSpec(type) !== undefined,
  check: (type, config) => {
    const s = nodeSpec(type);
    if (!s) return `there is no ${type} step`;
    const r = s.config.safeParse(s.migrate ? s.migrate(config) : config);
    return r.success ? null : r.error.issues.slice(0, 2).map((i) => `${i.path.map(String).join('.') || 'settings'}: ${i.message}`).join('; ');
  },
  ports: (type, config) => { const p = parsed(type, config); return p ? p.s.ports(p.config) : { in: ['in'], out: ['next'] }; },
  writes: (type, config) => { const p = parsed(type, config); return p ? p.s.writes(p.config) : []; },
  isTrigger: (type) => nodeSpec(type)?.category === 'trigger',
};

export const DEFAULT_NAME = 'Imported workflow';

// Read, drop secrets, convert: everything an import does before anything is saved.
export function convertFile(raw: unknown, name: string | undefined, d: ConvertDeps & { nodes: number }): Converted {
  const source = readSource(raw, { nodes: d.nodes, depth: d.limits.exprDepth });
  const { source: clean, dropped } = dropSecrets(source);
  return convertExternal(clean, dropped, name?.trim() || clean.name?.trim() || DEFAULT_NAME, d);
}
