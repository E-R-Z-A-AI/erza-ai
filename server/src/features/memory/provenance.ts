import { isHiddenFinding, MEMORY_SOURCE_KINDS, MEMORY_TRUST, type MemoryBasis, type MemoryLink, type MemoryProvenance, type MemoryStatus } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { scanText } from '../../shared/scan.ts';

const STATUSES: readonly MemoryStatus[] = ['current', 'superseded', 'quarantined'];
const LINK_KINDS: readonly MemoryLink['kind'][] = ['about-project', 'about-file', 'derived-from'];
const oneOf = <T extends string>(all: readonly T[], v: string | undefined): T | undefined => all.find((a) => a === v);

export function aboutProject(links: MemoryLink[], projectId: string | null): MemoryLink[] {
  const rest = links.filter((l) => l.kind !== 'about-project');
  return projectId ? [{ kind: 'about-project', target: projectId }, ...rest] : rest;
}

// An entry written before provenance existed is the person's own file, valid from its creation.
export function readProvenance(fields: Map<string, string>, createdAt: string): MemoryProvenance {
  let links: MemoryLink[] = [];
  try {
    const raw = JSON.parse(fields.get('links') || '[]') as unknown;
    if (Array.isArray(raw)) links = raw.filter((l): l is MemoryLink => !!l && oneOf(LINK_KINDS, l.kind) !== undefined && typeof l.target === 'string');
  } catch { /* unreadable links are dropped, the entry still loads */ }
  const event = fields.get('source_event');
  const quarantine = fields.get('quarantine');
  return {
    source: { kind: oneOf(MEMORY_SOURCE_KINDS, fields.get('source')) ?? 'person', ref: fields.get('source_ref') ?? '' },
    ...(event ? { sourceEventId: event } : {}),
    trust: oneOf(MEMORY_TRUST, fields.get('trust')) ?? 'stated',
    validFrom: fields.get('valid_from') || createdAt, validUntil: fields.get('valid_until') || null, recordedAt: fields.get('recorded') || createdAt,
    supersedes: (fields.get('supersedes') ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    status: oneOf(STATUSES, fields.get('status')) ?? 'current', links,
    ...(quarantine ? { quarantine } : {}),
  };
}

export function renderProvenance(p: MemoryProvenance): string {
  const rows: [string, string | undefined][] = [
    ['source', p.source.kind], ['source_ref', p.source.ref || undefined], ['source_event', p.sourceEventId], ['trust', p.trust], ['status', p.status],
    ['valid_from', p.validFrom], ['valid_until', p.validUntil ?? undefined], ['recorded', p.recordedAt], ['supersedes', p.supersedes.join(',') || undefined],
    ['links', p.links.length ? JSON.stringify(p.links) : undefined], ['quarantine', p.quarantine?.replace(/\s+/g, ' ')],
  ];
  return rows.flatMap(([k, v]) => (v ? [`${k}: ${v}\n`] : [])).join('');
}

const BY: readonly MemoryBasis['by'][] = ['rule', 'model', 'import'];

export function readBasis(fields: Map<string, string>): MemoryBasis | undefined {
  const by = oneOf(BY, fields.get('basis'));
  const because = fields.get('basis_because');
  if (!by || !because) return undefined;
  const from = oneOf(['person', 'reply'] as const, fields.get('basis_from'));
  const seen = Number(fields.get('basis_seen'));
  return {
    by, because, ...(fields.get('basis_quote') ? { quote: fields.get('basis_quote') } : {}), ...(from ? { from } : {}),
    ...(fields.get('basis_title') ? { sessionTitle: fields.get('basis_title') } : {}), ...(fields.get('basis_project') ? { sessionProjectId: fields.get('basis_project') } : {}),
    ...(seen > 0 ? { seen } : {}),
  };
}

export function renderBasis(b: MemoryBasis | undefined): string {
  if (!b) return '';
  const rows: [string, string | undefined][] = [['basis', b.by], ['basis_because', b.because], ['basis_quote', b.quote], ['basis_from', b.from], ['basis_title', b.sessionTitle], ['basis_project', b.sessionProjectId], ['basis_seen', b.seen ? String(b.seen) : undefined]];
  return rows.flatMap(([k, v]) => (v ? [`${k}: ${v.replace(/\s+/g, ' ').trim()}\n`] : [])).join('');
}

// Fails closed: a scanner error holds the entry. The person's own words are never held: they were warned and chose to save, and sessions strip hidden characters anyway.
export function quarantineReason(texts: (string | undefined)[], config: Config, own: boolean): string | undefined {
  try {
    const findings = scanText(texts.filter(Boolean).join('\n'), config).filter((f) => !own && (isHiddenFinding(f) || f.kind === 'steering'));
    return findings[0]?.reason;
  } catch {
    return 'The text could not be scanned, so it is held.';
  }
}

export const isActive = (e: MemoryProvenance, now: Date): boolean => {
  const at = now.toISOString();
  return e.status === 'current' && e.validFrom <= at && (e.validUntil === null || e.validUntil > at);
};
