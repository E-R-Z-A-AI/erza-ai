import { ERZA_EFFORTS, type CatalogRuntime, type ErzaEffort, type RunCeiling, type SessionEffort } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { loadCatalog, mapEffort } from '../models/index.ts';

// Levels each runtime accepts when the model is not in the catalog.
const RUNTIME_LEVELS: Partial<Record<CatalogRuntime, string[]>> = { claude: ['low', 'medium', 'high'], codex: ['low', 'medium', 'high'], grok: ['low', 'medium', 'high', 'xhigh'], agy: ['low', 'medium', 'high', 'xhigh', 'max'] };

export interface EffortChoice { effort?: ErzaEffort; profile?: string }

export function resolveEffort(config: Config, runtime: string, model: string | null, choice: EffortChoice): SessionEffort | null {
  const profileId = choice.profile ?? (choice.effort ? undefined : config.effortProfileDefault || undefined);
  const profile = profileId ? config.effortProfiles.find((p) => p.id === profileId) : undefined;
  if (profileId && !profile) throw new Error(`No effort profile '${profileId}'. Profiles: ${config.effortProfiles.map((p) => p.id).join(', ')}.`);
  const requested = choice.effort ?? profile?.effort;
  if (!requested) return null;
  const entry = model ? loadCatalog(config).entries.find((e) => e.id === model && (e.runtimes as string[]).includes(runtime)) : undefined;
  const supported = entry ? entry.effort : RUNTIME_LEVELS[runtime as CatalogRuntime] ?? null;
  const { level, mapped, note } = mapEffort(requested, supported);
  const caps: RunCeiling | undefined = profile ? { minutes: profile.wallClockMs === null ? null : Math.max(1, Math.ceil(profile.wallClockMs / 60_000)), turns: profile.maxTurns, budgetUsd: profile.budgetUsd } : undefined;
  return { requested, ...(profile ? { profileId: profile.id } : {}), level, mapped, note, ...(caps ? { caps } : {}) };
}

export const isEffort = (v: unknown): v is ErzaEffort => (ERZA_EFFORTS as readonly unknown[]).includes(v);

const tighter = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b));

// A profile only tightens a limit already set, or fills one left open; it never loosens the person's or the config's.
export const withProfileCaps = (own: RunCeiling, caps: RunCeiling | undefined): RunCeiling => caps
  ? { minutes: tighter(own.minutes, caps.minutes), turns: tighter(own.turns, caps.turns), budgetUsd: tighter(own.budgetUsd, caps.budgetUsd) }
  : own;
