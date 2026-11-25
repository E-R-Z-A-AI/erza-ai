import fs from 'node:fs';
import { TASK_KINDS, type CatalogEntry } from '../../../../contracts/api.ts';
import { writeAtomic } from '../../shared/atomic-write.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { entryOf, loadCatalog, type DiscoveredModel } from './catalog.ts';

const FIELDS = ['tier', 'kinds', 'contextTokens', 'toolCalling', 'vision', 'effort'] as const;
const positive = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0;

function checked(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of FIELDS) if (f in body) out[f] = body[f];
  const price = body.price as { inPerM?: unknown; outPerM?: unknown } | null | undefined;
  if (price) {
    if ((price.inPerM != null && !positive(price.inPerM)) || (price.outPerM != null && !positive(price.outPerM))) throw new HttpError('A price must be a positive number; leave it blank when unknown.', 422);
    out.price = { inPerM: price.inPerM ?? null, outPerM: price.outPerM ?? null, checkedAt: new Date().toISOString().slice(0, 10) };
  } else if ('price' in body) out.price = null;
  if (out.contextTokens != null && !positive(out.contextTokens)) throw new HttpError('Context must be a positive number of tokens.', 422);
  if (out.tier != null && (typeof out.tier !== 'string' || !out.tier.trim())) throw new HttpError('A tier is a name from the routing policy, or blank for unrated.', 422);
  if (out.kinds != null && (!Array.isArray(out.kinds) || out.kinds.some((k) => !(TASK_KINDS as readonly unknown[]).includes(k)))) throw new HttpError(`kinds must list kinds from ${TASK_KINDS.join(', ')}.`, 422);
  return out;
}

// The person's entry replaces the shipped or discovered one with the same provider and id; a blank stays unknown.
export function saveCatalogEntry(config: Config, provider: string, id: string, body: Record<string, unknown>, discovered: DiscoveredModel[]): CatalogEntry {
  const known = loadCatalog(config, discovered).entries.find((e) => e.provider === provider && e.id === id);
  if (!known) throw new HttpError(`No model ${id} from ${provider} is known; add its provider first.`, 404);
  let user: unknown[] = [];
  try { user = fs.existsSync(config.modelCatalogUserFile) ? (JSON.parse(fs.readFileSync(config.modelCatalogUserFile, 'utf8')) as unknown[]) : []; } catch { throw new HttpError(`Your catalog file ${config.modelCatalogUserFile} cannot be read, so it was not changed.`, 409); }
  const mine = user.find((e) => (e as CatalogEntry).provider === provider && (e as CatalogEntry).id === id) as Record<string, unknown> | undefined;
  const merged = { ...known, ...mine, ...checked(body), id, provider, source: known.source || 'set by you' };
  const entry = entryOf(merged);
  if (!entry) throw new HttpError('That entry is not valid.', 422);
  writeAtomic(config.modelCatalogUserFile, `${JSON.stringify([...user.filter((e) => e !== mine), merged], null, 2)}\n`);
  return entry;
}
