import { createHash } from 'node:crypto';
import type { WorkflowVersion } from '../../../../contracts/workflows.ts';
import { canonical } from '../workflows/index.ts';

export type ClosureKind = 'persona' | 'profile' | 'tool' | 'spec' | 'rule' | 'workflow';
export interface ClosureSource { get(kind: ClosureKind, id: string): { content: unknown } | null }
export interface ClosureEntry { kind: ClosureKind; id: string; contentHash: string; path: string }
export interface Reference { kind: ClosureKind; id: string; by: string }

const SAFE_ID = /^[\w.-]{1,80}$/;
export const hashOf = (value: unknown): string => createHash('sha256').update(canonical(value)).digest('hex');

export class Unresolved extends Error {}

// The profile a step runs on: its own, or the cheap one a guard asks.
export const profileOf = (config: unknown): string | undefined => { const c = (config ?? {}) as { profileId?: string; model?: { profileId?: string } }; return c.profileId ?? c.model?.profileId; };

// Everything the version names: its pins, the personas and profiles its steps use, and the profile each persona runs on.
export function resolveClosure(version: WorkflowVersion, source: ClosureSource, extra: Reference[] = []): { entries: ClosureEntry[]; contents: Map<string, unknown> } {
  const contents = new Map<string, unknown>();
  const entries: ClosureEntry[] = [];
  const take = (ref: Reference): unknown => {
    const key = `${ref.kind}/${ref.id}`;
    if (contents.has(key)) return contents.get(key);
    if (ref.kind === 'profile' && ref.id.startsWith('local:')) throw new Unresolved(`profile "${ref.id}" (${ref.by}) is a model on this computer, which a client does not have; use an API provider profile.`);
    if (!SAFE_ID.test(ref.id)) throw new Unresolved(`${ref.kind} "${ref.id}" (${ref.by}) has an id that cannot be a file name.`);
    const found = source.get(ref.kind, ref.id);
    if (!found) throw new Unresolved(`${ref.kind} "${ref.id}" (${ref.by}) is outside the closure: ERZA has nothing to put in the export for it.`);
    contents.set(key, found.content);
    entries.push({ kind: ref.kind, id: ref.id, contentHash: hashOf(found.content), path: `closure/${ref.kind}/${ref.id}.json` });
    return found.content;
  };
  for (const pin of version.pins) take({ kind: pin.kind, id: pin.id, by: 'pinned by the version' });
  for (const node of version.definition.nodes) {
    const c = (node.config ?? {}) as { personaId?: string };
    const profileId = profileOf(node.config);
    if (profileId) take({ kind: 'profile', id: profileId, by: `used by step "${node.id}"` });
    if (c.personaId) {
      const persona = take({ kind: 'persona', id: c.personaId, by: `used by step "${node.id}"` }) as { profileId?: string };
      if (persona.profileId) take({ kind: 'profile', id: persona.profileId, by: `run by persona "${c.personaId}"` });
    }
  }
  for (const ref of extra) take(ref);
  return { entries, contents };
}
